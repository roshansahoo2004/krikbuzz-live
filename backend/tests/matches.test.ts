import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { afterAll, beforeAll, it, expect } from "vitest";
import request from "supertest";
import { createApp, redisClient } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { database } from "../src/database.js";
import {
  Simulator,
  sequence,
  matchView,
  type CommittedBall,
} from "../src/simulator.js";
import { hashPassword } from "../src/auth.js";

const config = readConfig();
const schema = "test_" + randomUUID().replaceAll("-", "");
const url = new URL(config.DATABASE_URL);
url.searchParams.set("schema", schema);
const db = database(url.href);
const standby = database(url.href);
const redis = redisClient(config.REDIS_URL);
const events: CommittedBall[] = [];
const publish = (event: CommittedBall) => {
  events.push(event);
};
const wickets = () => 0.09;
const writer = new Simulator(db, 2000, publish, wickets);
const other = new Simulator(standby, 2000, publish, wickets);
const path = "/api/matches/demo";
const view = async () =>
  matchView(await db.match.findUniqueOrThrow({ where: { id: "demo" } }));
let api: ReturnType<typeof createApp>;
let created = false;
beforeAll(async () => {
  // Only tear down a fresh, private schema that this test created.
  await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
  created = true;
  execFileSync(
    process.execPath,
    ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url.href } },
  );
  expect(await db.$queryRaw`SELECT current_schema() AS name`).toEqual([
    { name: schema },
  ]);
  await redis.connect();
  api = createApp(config, db, redis, schema + ":", writer);
  await Promise.all([writer.initialize(), other.initialize()]);
}, 30000);
afterAll(async () => {
  if (redis.isOpen) redis.destroy();
  await standby.$disconnect();
  try {
    if (created)
      await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  } finally {
    await db.$disconnect();
  }
});

it("initializes once and persists all-out transitions, a tie and a new cycle", async () => {
  for (let seq = 1; seq <= 20; seq++) await writer.deliver("admin");
  expect(events[9]).toMatchObject({
    seq: 10,
    innings: 1,
    inningsComplete: true,
    scoreboard: { wickets: 10 },
  });
  expect(events[10]).toMatchObject({
    seq: 11,
    innings: 2,
    scoreboard: { target: 1 },
  });
  expect(events[19]).toMatchObject({
    seq: 20,
    cycle: 1,
    matchComplete: true,
    result: { by: "tie" },
  });
  expect(await view()).toMatchObject({
    lastSeq: 20,
    cycle: 2,
    innings: 1,
    scoreboard: { runs: 0 },
    previousResult: { by: "tie" },
  });
  expect(await db.matchCycle.count()).toBe(2);
  expect(await db.innings.count()).toBe(3);
  const response = await request(api)
    .get(path + "/balls?since=0")
    .expect(200);
  expect(response.body).toEqual({ balls: events });
}, 15000);

it("reloads committed state after disconnect and a fresh simulator", async () => {
  const before = await view();
  await standby.$disconnect();
  const fresh = new Simulator(standby, 2000, publish, () => 0.5);
  await fresh.initialize();
  const event = await fresh.deliver("admin");
  expect(event).toMatchObject({
    seq: before.lastSeq + 1,
    cycle: before.cycle,
    innings: before.innings,
  });
  expect((await view()).scoreboard).toEqual(event!.scoreboard);
});
it("pages one historical cycle without exposing internal job fields", async () => {
  const { body } = await request(api)
    .get(path + "/archive?cycle=1&before=12")
    .expect(200);
  expect(body).toEqual({
    cycle: 1,
    balls: events.slice(0, 11),
    nextBefore: null,
  });
  await request(api)
    .get(path + "/archive?cycle=500")
    .expect(404);
  await request(api)
    .get(path + "/archive?before=9007199254740992")
    .expect(400);
  await request(api)
    .get(path + "/archive?cycle=0")
    .expect(400);
});
it("serializes concurrent admin deliveries across clients", async () => {
  const before = await view();
  const rows = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      (i % 2 ? writer : other).deliver("admin"),
    ),
  );
  expect(rows.map((b) => b!.seq).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 8 }, (_, i) => before.lastSeq + i + 1),
  );
  expect(await db.ball.count()).toBe(before.lastSeq + 8);
});
it("rolls back an inserted ball if the state update fails and publishes nothing", async () => {
  const before = await view();
  const count = events.length;
  await db.$executeRawUnsafe(
    'ALTER TABLE "Match" ADD CONSTRAINT fail_update CHECK ("lastSeq" <= ' +
      before.lastSeq +
      ")",
  );
  try {
    await expect(writer.deliver("admin")).rejects.toThrow();
    expect(await view()).toEqual(before);
    expect(await db.ball.count()).toBe(before.lastSeq);
    expect(events).toHaveLength(count);
  } finally {
    await db.$executeRaw`ALTER TABLE "Match" DROP CONSTRAINT fail_update`;
  }
});
it("admits one worker per deadline and transfers the next tick to the survivor", async () => {
  const due = () =>
    db.match.update({
      where: { id: "demo" },
      data: { nextDueAt: new Date(0) },
    });
  await due();
  const before = await view();
  const contenders = await Promise.all([
    writer.deliver("scheduled"),
    other.deliver("scheduled"),
  ]);
  expect(contenders.filter(Boolean)).toHaveLength(1);
  const survivor = contenders[0] ? other : writer;
  expect(await survivor.deliver("scheduled")).toBeNull();
  await due();
  expect((await survivor.deliver("scheduled"))!.seq).toBe(before.lastSeq + 2);
  await writer.deliver("admin");
  expect(await other.deliver("scheduled")).toBeNull();
});
it("returns a consistent public match with two teams and player stats", async () => {
  const { body } = await request(api).get("/api/matches").expect(200);
  expect(body).toEqual({ matches: [await view()] });
  expect(body.matches[0]).toMatchObject({
    simulated: true,
    id: "demo",
    teams: [
      { id: "IND", name: "India" },
      { id: "AUS", name: "Australia" },
    ],
  });
  expect(body.matches[0].batting).toHaveLength(11);
  expect(body.matches[0].bowling).toHaveLength(5);
});
it("streams all pages of exclusive ordered history across cycles without rounding", async () => {
  const before = await view();
  const generator = new Simulator(db, 2000, undefined, () => 0.5);
  for (let i = 0; i < 258; i++) await generator.deliver("admin");
  const { body } = await request(api)
    .get(path + "/balls?since=" + before.lastSeq)
    .expect(200);
  expect(body.balls).toHaveLength(258);
  for (const [i, b] of body.balls.entries()) {
    expect(b).toMatchObject({
      type: "ball",
      simulated: true,
      matchId: "demo",
      seq: before.lastSeq + i + 1,
    });
  }
  const last = await view();
  await request(api)
    .get(path + "/balls?since=" + last.lastSeq)
    .expect(200, { balls: [] });
  await request(api)
    .get(path + "/balls?since=9007199254740991")
    .expect(200, { balls: [] });
  expect(() => sequence(9007199254740992n)).toThrow();
}, 30000);
it.each([
  "-1",
  "1.2",
  "abc",
  "9007199254740992",
  "1e3",
  "",
  "1&since=2",
  "0&other=1",
])("rejects invalid since=%s", async (value) => {
  await request(api)
    .get(path + "/balls?since=" + value)
    .expect(400);
});
it("rejects unknown IDs", async () => {
  await request(api).get("/api/matches/unknown/balls").expect(404);
});
it("enforces admin role on simulate and rejects score overrides", async () => {
  const password = randomUUID();
  const email = schema + "@example.com";
  const data = {
    email,
    name: "Fan",
    passwordHash: await hashPassword(password),
  };
  const user = await db.user.create({ data });
  const login = await request(api)
    .post("/api/auth/login")
    .send({ email, password })
    .expect(200);
  const simulate = () => request(api).post(path + "/simulate");
  const before = await view();
  await simulate().expect(401);
  await simulate().auth(login.body.token, { type: "bearer" }).expect(403);
  await db.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
  const admin = () => simulate().auth(login.body.token, { type: "bearer" });
  await admin().send({ runs: 100 }).expect(400);
  await request(api)
    .post("/api/matches/unknown/simulate")
    .auth(login.body.token, { type: "bearer" })
    .expect(404);
  const response = await admin().expect(200);
  expect(response.body).toMatchObject({
    type: "ball",
    seq: before.lastSeq + 1,
  });
  expect(events.at(-1)).toEqual(response.body);
  expect((await view()).lastSeq).toBe(response.body.seq);
}, 10000);

it("runs only when started and drains the scheduler on stop", async () => {
  await db.match.update({
    where: { id: "demo" },
    data: { nextDueAt: new Date(0) },
  });
  const before = await view();
  const notifications: CommittedBall[] = [];
  const simulator = new Simulator(
    db,
    50,
    (event) => {
      notifications.push(event);
    },
    () => 0.03,
  );
  await wait(100);
  expect((await view()).lastSeq).toBe(before.lastSeq);
  const stop = simulator.start();
  try {
    await expect
      .poll(() => notifications.length, { timeout: 3000 })
      .toBeGreaterThanOrEqual(2);
  } finally {
    await stop();
  }
  const stopped = await view();
  expect(stopped.lastSeq).toBe(before.lastSeq + notifications.length);
  expect(notifications[0]).toMatchObject({
    isLegal: false,
    extras: { wides: 2 },
  });
  expect(stopped.scoreboard.legalBalls).toBe(before.scoreboard.legalBalls);
  await wait(150);
  expect(await view()).toEqual(stopped);
});
it("returns stable pages when illegal deliveries extend an innings", async () => {
  const machine = new Simulator(db, 2000, undefined, () => 0.03);
  const { cycle } = await view();
  for (let i = 0; i < 130; i++) await machine.deliver("admin");
  const route = path + "/archive?cycle=" + cycle;
  const newest = (await request(api).get(route).expect(200)).body;
  expect(newest.balls).toHaveLength(128);
  expect(newest.nextBefore).toBe(newest.balls[0].seq);
  await machine.deliver("admin");
  const earlier = (
    await request(api)
      .get(route + "&before=" + newest.nextBefore)
      .expect(200)
  ).body;
  expect(earlier.nextBefore).toBeNull();
  const all = [...earlier.balls, ...newest.balls];
  expect(
    all.every((b, i) => b.seq === all[0].seq + i && b.cycle === cycle),
  ).toBe(true);
  expect(all.at(-1).seq).toBe((await view()).lastSeq - 1);
}, 30000);
