import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import jwt from "jsonwebtoken";
import request from "supertest";
import { database } from "../src/database.js";
import { createApp, redisClient } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { Simulator, matchView } from "../src/simulator.js";
import {
  actualBucket,
  buckets,
  pointsFor,
  eligibleOver,
  settleOver,
} from "../src/predictions.js";
import { hashPassword } from "../src/auth.js";

describe("scoring", () => {
  it.each([
    [0, "0-5"],
    [5, "0-5"],
    [6, "6-10"],
    [10, "6-10"],
    [11, "11+"],
    [120, "11+"],
  ] as const)("maps %i", (n, b) => expect(actualBucket(n)).toBe(b));
  it.each([
    [4, [10, 3, 0]],
    [8, [3, 10, 3]],
    [14, [0, 3, 10]],
  ] as const)("all picks against %i", (n, expected) =>
    expect(buckets.map((b) => pointsFor(b, n))).toEqual(expected),
  );
  it.each([-1, NaN, Infinity, 1.5])("rejects invalid runs %i", (n) =>
    expect(() => actualBucket(n)).toThrow(),
  );
  it("rejects unknown buckets", () =>
    expect(() => pointsFor("invalid" as never, 4)).toThrow());
  it("maps legal counts and attempts at boundaries", () => {
    const next = (legalBalls: number, attempts: number) =>
      eligibleOver({ legalBalls, attempts });
    expect([
      next(0, 0),
      next(0, 1),
      next(29, 5),
      next(30, 0),
      next(30, 1),
      next(114, 0),
      next(114, 1),
    ]).toEqual([1, 2, 6, 6, 7, 20, null]);
  });
});

describe("prediction transactions", () => {
  const config = { ...readConfig(), JWT_SECRET: randomUUID() };
  const schema = "pred_" + randomUUID().replaceAll("-", "");
  const url = new URL(config.DATABASE_URL);
  url.searchParams.set("schema", schema);
  const db = database(url.href);
  const other = database(url.href);
  const redis = redisClient(config.REDIS_URL);
  const path = "/api/matches/demo/";
  const ids = Array.from({ length: 5 }, () => randomUUID()).sort();
  const token = (i: number) =>
    jwt.sign({}, config.JWT_SECRET, {
      subject: ids[i]!,
      issuer: "krikbuzz-api",
      audience: "krikbuzz-live",
      expiresIn: 3600,
    });
  const simulator = (random: number) =>
    new Simulator(db, 2000, undefined, () => random);
  const wicket = simulator(0.09);
  const dot = simulator(0.3);
  const view = async () =>
    matchView(await db.match.findUniqueOrThrow({ where: { id: "demo" } }));
  let apps: ReturnType<typeof createApp>[] = [];
  const post = (i = 0, server = 0) =>
    request(apps[server]!)
      .post(path + "predictions")
      .auth(token(i), { type: "bearer" });
  const pick = (over = 1, bucket = "0-5", innings = 1) => ({
    over,
    bucket,
    innings,
  });
  const mine = async (i = 0, cycle?: number) =>
    (
      await request(apps[0]!)
        .get(path + "predictions/me" + (cycle ? "?cycle=" + cycle : ""))
        .auth(token(i), { type: "bearer" })
        .expect(200)
    ).body;
  const board = async (cycle?: number) =>
    (
      await request(apps[1]!)
        .get(path + "leaderboard" + (cycle ? "?cycle=" + cycle : ""))
        .expect(200)
    ).body.leaderboard;
  let created = false;
  beforeAll(async () => {
    await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
    created = true;
    execFileSync(
      process.execPath,
      ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
      { env: { ...process.env, DATABASE_URL: url.href } },
    );
    await redis.connect();
    apps = [db, other].map((client) =>
      createApp(config, client, redis, schema + ":"),
    );
    const passwordHash = await hashPassword(randomUUID());
    await db.user.createMany({
      data: ids.map((id, i) => ({
        id,
        name: "Fan " + i,
        email: id + "@example.com",
        role: i === 4 ? "ADMIN" : "FAN",
        passwordHash,
      })),
    });
    await wicket.initialize();
  }, 30000);
  afterAll(async () => {
    if (redis.isOpen) redis.destroy();
    await other.$disconnect();
    try {
      if (created)
        await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
    } finally {
      await db.$disconnect();
    }
  });
  // Finish any played cycle through the real writer. Keep earlier history intact.
  beforeEach(async () => {
    let v = await view();
    if (
      v.innings !== 1 ||
      v.scoreboard.legalBalls ||
      v.attempts ||
      (await db.prediction.count({ where: { cycle: v.cycle } }))
    ) {
      const cycle = v.cycle;
      for (let i = 0; i < 25 && v.cycle === cycle; i++) {
        await wicket.deliver("admin");
        v = await view();
      }
      expect(v.cycle).toBe(cycle + 1);
    }
  });
  it("requires a fan identity and a known match", async () => {
    await request(apps[0]!)
      .post(path + "predictions")
      .send(pick())
      .expect(401);
    await request(apps[0]!)
      .post(path + "predictions")
      .auth("bad", { type: "bearer" })
      .send(pick())
      .expect(401);
    await post(4).send(pick()).expect(403);
    await request(apps[0]!)
      .post("/api/matches/other/predictions")
      .auth(token(0), { type: "bearer" })
      .send(pick())
      .expect(404);
    await request(apps[0]!).get("/api/matches/other/leaderboard").expect(404);
    await request(apps[0]!)
      .get(path + "predictions/me")
      .expect(401);
  });
  it.each([
    { innings: 0 },
    { innings: 3 },
    { over: 0 },
    { over: 21 },
    { over: 2.5 },
    { bucket: "6+" },
    { userId: ids[1] },
    { points: 10 },
    { role: "ADMIN" },
    { status: "SETTLED" },
    { cycle: 1 },
  ])("rejects invalid fields %#", async (change) => {
    await post()
      .send({ ...pick(), ...change })
      .expect(400);
  });
  it("returns a server window, private picks and empty leaderboard", async () => {
    expect(await board()).toEqual([]);
    await post().send(pick(2)).expect(409);
    await post()
      .send(pick(1, "0-5", 2))
      .expect(409);
    await post().set("X-Match-Cycle", "9999").send(pick()).expect(409);
    const cycle = (await view()).cycle;
    await post().set("X-Match-Cycle", String(cycle)).send(pick()).expect(201);
    await post().send(pick()).expect(409);
    const guest = await request(apps[0]!)
      .get(path + "predictions/window")
      .expect(200);
    expect(guest.body).toMatchObject({
      cycle,
      innings: 1,
      over: 1,
      open: true,
      prediction: null,
      serverTime: expect.any(String),
      nextDueAt: expect.any(String),
    });
    const fan = await request(apps[0]!)
      .get(path + "predictions/window")
      .auth(token(0), { type: "bearer" })
      .expect(200);
    expect(fan.body.prediction).toMatchObject({
      status: "PENDING",
      bucket: "0-5",
      actualBucket: null,
    });
    expect((await mine(1)).predictions).toEqual([]);
    await request(apps[0]!)
      .get(path + "predictions/me?userId=" + ids[0])
      .auth(token(1), { type: "bearer" })
      .expect(400);
  });
  it("accepts one of twelve simultaneous requests on two app instances", async () => {
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, i) => post(0, i % 2).send(pick())),
    );
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(replies.filter((r) => r.status === 409)).toHaveLength(11);
    expect((await mine()).predictions).toHaveLength(1);
  });
  it.each([0.03, 0.05])(
    "locks even on an illegal first attempt %f",
    async (random) => {
      const delivery = simulator(random);
      await delivery.deliver("admin");
      await post().send(pick()).expect(409);
      await post().send(pick(2)).expect(201);
      await delivery.deliver("admin");
      await post(1).send(pick()).expect(409);
      expect((await view()).scoreboard.legalBalls).toBe(0);
    },
  );
  it.each([true, false])(
    "serializes prediction and first wide with prediction first = %s",
    async (predictionFirst) => {
      // Hold a third lock until pg_blocking_pids confirms that the chosen
      // operation is queued. The other request then cannot overtake it.
      let pending!: Promise<request.Response>;
      let delivery!: ReturnType<Simulator["deliver"]>;
      const wide = new Simulator(other, 2000, undefined, () => 0.03);
      await db.$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid() AS pid FROM "Match" WHERE id='demo' FOR UPDATE`;
        const predict = () => {
          pending = post()
            .send(pick())
            .then((r) => r);
        };
        const bowl = () => {
          delivery = wide.deliver("admin");
        };
        if (predictionFirst) predict();
        else bowl();
        await expect
          .poll(
            async () => {
              const [check] = await tx.$queryRaw<
                { waiting: boolean }[]
              >`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE ${lock!.pid}::int=ANY(pg_blocking_pids(pid))) AS waiting`;
              return check!.waiting;
            },
            { timeout: 2500 },
          )
          .toBe(true);
        if (predictionFirst) bowl();
        else predict();
      });
      await delivery;
      expect((await pending).status).toBe(predictionFirst ? 201 : 409);
      expect((await mine()).predictions.length).toBe(Number(predictionFirst));
    },
  );
  it("includes all extras, survives a writer restart, ranks ties and settles only once", async () => {
    const cycle = (await view()).cycle;
    for (const [i, b] of ["0-5", "0-5", "6-10", "11+"].entries())
      await post(i).send(pick(1, b)).expect(201);
    await simulator(0.03).deliver("admin"); // two wides
    await simulator(0.05).deliver("admin"); // one no-ball
    for (let i = 0; i < 5; i++) await dot.deliver("admin");
    expect((await mine()).predictions[0].status).toBe("PENDING");
    expect(await board()).toEqual([]);
    const restarted = new Simulator(other, 2000, undefined, () => 0.3);
    await restarted.initialize();
    await restarted.deliver("admin");
    expect((await mine()).predictions[0]).toMatchObject({
      status: "SETTLED",
      actualRuns: 3,
      actualBucket: "0-5",
      points: 10,
      settledAt: expect.any(String),
    });
    const target = { matchId: "demo", cycle, innings: 1, over: 1 };
    await Promise.all(
      [db, other].map((client) =>
        client.$transaction((tx) =>
          settleOver(tx, target, 3, false, new Date()),
        ),
      ),
    );
    const rows = await board();
    expect(rows.map((r: { userId: string }) => r.userId)).toEqual(
      ids.slice(0, 4),
    );
    expect(rows[0]).toEqual({
      userId: ids[0],
      rank: 1,
      name: "Fan 0",
      totalPoints: 10,
      correct: 1,
      adjacent: 0,
      incorrect: 0,
      settled: 1,
    });
    expect(rows[2]).toMatchObject({ totalPoints: 3, adjacent: 1 });
    expect(rows[3]).toMatchObject({ totalPoints: 0, incorrect: 1 });
    await post(1).send(pick(2)).expect(201);
    for (let i = 0; i < 6; i++) await dot.deliver("admin");
    expect((await board())[0]).toMatchObject({
      userId: ids[1],
      correct: 2,
      totalPoints: 20,
      settled: 2,
    });
  });
  it("rolls back both the ball and its settlement if the scoreboard write fails", async () => {
    await post().send(pick()).expect(201);
    for (let i = 0; i < 5; i++) await dot.deliver("admin");
    const seq = (await view()).lastSeq;
    await db.$executeRawUnsafe(
      'ALTER TABLE "Match" ADD CONSTRAINT stop_tick CHECK ("lastSeq"<=' +
        seq +
        ")",
    );
    try {
      await expect(dot.deliver("admin")).rejects.toThrow();
    } finally {
      await db.$executeRaw`ALTER TABLE "Match" DROP CONSTRAINT stop_tick`;
    }
    expect((await view()).lastSeq).toBe(seq);
    expect((await mine()).predictions[0].status).toBe("PENDING");
    await dot.deliver("admin");
    expect((await mine()).totalPoints).toBe(10);
  });
  it("settles partial all-out and chase overs, voids unplayed picks and separates cycles", async () => {
    const cycle = (await view()).cycle;
    for (let i = 0; i < 6; i++) await wicket.deliver("admin");
    await post().send(pick(2)).expect(201);
    await wicket.deliver("admin");
    await post().send(pick(3)).expect(201);
    for (let i = 0; i < 3; i++) await wicket.deliver("admin");
    const first = await mine();
    expect(first.predictions[0]).toMatchObject({
      status: "VOID",
      points: 0,
      actualRuns: null,
    });
    expect(first.predictions[1]).toMatchObject({
      status: "SETTLED",
      actualRuns: 0,
      points: 10,
    });
    await post().send(pick(1)).expect(409);
    await post()
      .send(pick(1, "0-5", 2))
      .expect(201);
    await dot.deliver("admin");
    await post()
      .send(pick(2, "0-5", 2))
      .expect(201);
    await simulator(0.5).deliver("admin");
    expect((await view()).cycle).toBe(cycle + 1);
    expect(await board()).toEqual([]);
    expect((await mine()).predictions).toEqual([]);
    expect((await mine(0, cycle)).predictions.slice(0, 2)).toMatchObject([
      { status: "VOID" },
      { status: "SETTLED", points: 10, actualRuns: 1 },
    ]);
    expect((await board(cycle))[0]).toMatchObject({
      totalPoints: 20,
      settled: 2,
    });
    await post().set("X-Match-Cycle", String(cycle)).send(pick()).expect(409);
    await post().send(pick()).expect(201);
  });
});
