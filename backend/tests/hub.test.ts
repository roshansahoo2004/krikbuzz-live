import { createServer } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocket, type ClientOptions } from "ws";
import { createClient } from "redis";
import { beforeAll, afterAll, afterEach, expect, it, vi } from "vitest";
import { readConfig } from "../src/config.js";
import { database } from "../src/database.js";
import { Simulator, type CommittedBall, ballView } from "../src/simulator.js";
import { leaderboard, readWindow, submit } from "../src/predictions.js";
import { hashPassword } from "../src/auth.js";
import { attachHub, historyStore } from "../src/hub.js";
import { ballBus } from "../src/bus.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const config = readConfig();
const schema = "test_" + randomUUID().replaceAll("-", "");
const url = new URL(config.DATABASE_URL);
url.searchParams.set("schema", schema);
const db = database(url.href);
const redis = createClient({ url: config.REDIS_URL });
const store = historyStore(db);
const silent = new Simulator(db, 2000, undefined, () => 0.09);
const latest = async () => (await store.high("demo"))!;
const origin = "https://fan.example.com";
const cleanup: Array<() => Promise<void>> = [];
let created = false;

async function serve(
  options: Partial<Parameters<typeof attachHub>[2]> = {},
  source = store,
) {
  const server = createServer();
  const hub = attachHub(server, source, {
    origins: [origin],
    reconcileMs: 60000,
    ...options,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const base = "ws://127.0.0.1:" + address.port;
  async function shutdown() {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  cleanup.push(shutdown);
  async function open(since: number, settings: ClientOptions = {}) {
    const ws = new WebSocket(
      base + "/ws?matchId=demo&since=" + since,
      settings,
    );
    const balls: CommittedBall[] = [];
    ws.on("message", (raw) => balls.push(JSON.parse(raw.toString())));
    await once(ws, "open");
    return { ws, balls };
  }
  const writer = new Simulator(
    db,
    2000,
    (b) => hub.notify(b.matchId),
    () => 0.09,
  );
  return { base, hub, open, writer, shutdown };
}
beforeAll(async () => {
  await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
  created = true;
  execFileSync(
    process.execPath,
    ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url.href } },
  );
  await redis.connect();
  await silent.initialize();
  for (let i = 0; i < 70; i++) await silent.deliver("admin");
}, 30000);
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
  vi.restoreAllMocks();
});
afterAll(async () => {
  if (redis.isOpen) redis.destroy();
  try {
    if (created)
      await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  } finally {
    await db.$disconnect();
  }
});

it.each([
  ["/bad?matchId=demo", 404],
  ["/ws?matchId=unknown", 404],
  ["/ws", 400],
  ["/ws?matchId=demo&since=-1", 400],
  ["/ws?matchId=demo&since=1.2", 400],
  ["/ws?matchId=demo&since=abc", 400],
  ["/ws?matchId=demo&since=9007199254740992", 400],
  ["/ws?matchId=demo&since=1&since=2", 400],
  ["/ws?matchId=demo&since=9007199254740991", 409],
])("rejects %s", async (path, status) => {
  const { base } = await serve();
  await expect(once(new WebSocket(base + path), "open")).rejects.toThrow(
    String(status),
  );
});
it("checks browser origins, defaults to replay from zero and caps connections", async () => {
  const { base } = await serve({ maxClients: 1 });
  const url = base + "/ws?matchId=demo";
  await expect(
    once(new WebSocket(url, { origin: "https://bad.example" }), "open"),
  ).rejects.toThrow("403");
  const ws = new WebSocket(url, { origin });
  const [raw] = await once(ws, "message");
  expect(JSON.parse(raw.toString()).seq).toBe(1);
  await expect(once(new WebSocket(url), "open")).rejects.toThrow("503");
});
it("rejects a demo that is absent from PostgreSQL", async () => {
  const { base } = await serve({}, { ...store, high: async () => null });
  await expect(
    once(new WebSocket(base + "/ws?matchId=demo"), "open"),
  ).rejects.toThrow("404");
});
it("replays multiple pages across cycles with concurrent commits and duplicate signals", async () => {
  const gate = deferred();
  const entered = deferred();
  const { open, writer, hub } = await serve(
    {},
    {
      ...store,
      page: async (...args) => {
        entered.resolve();
        await gate.promise;
        return store.page(...args);
      },
    },
  );
  const { balls } = await open(0);
  await entered.promise;
  await writer.deliver("admin");
  await writer.deliver("admin");
  hub.notify("demo");
  expect(balls).toHaveLength(0);
  gate.resolve();
  const expected = (await db.ball.findMany({ orderBy: { seq: "asc" } })).map(
    ballView,
  );
  await expect.poll(() => balls.length).toBe(expected.length);
  expect(balls).toEqual(expected);
  expect(balls[0]).toMatchObject({ type: "ball", seq: 1, matchId: "demo" });
  expect(balls.some((b) => b.innings === 2)).toBe(true);
  expect(balls.at(-1)!.cycle).toBeGreaterThan(1);
  expect(balls.every((b) => Number.isSafeInteger(b.seq))).toBe(true);
  const next = await writer.deliver("admin");
  await expect.poll(() => balls.at(-1)).toEqual(next);
});
it("does not miss a commit between validation and joining", async () => {
  let first = true;
  const since = await latest();
  const { open } = await serve(
    {},
    {
      ...store,
      high: async (id) => {
        const high = await store.high(id);
        if (first) {
          first = false;
          await silent.deliver("admin");
        }
        return high;
      },
    },
  );
  const { balls } = await open(since);
  await expect.poll(() => balls.map((b) => b.seq)).toEqual([since + 1]);
});
it("cancels abandoned replay before fetching a second page", async () => {
  const gate = deferred();
  const page = vi.fn(async (...args: Parameters<typeof store.page>) => {
    await gate.promise;
    return store.page(...args);
  });
  const { open, hub } = await serve({}, { ...store, page });
  const { ws } = await open(0);
  await expect.poll(() => page.mock.calls.length).toBe(1);
  ws.terminate();
  await expect.poll(() => hub.size()).toBe(0);
  gate.resolve();
  await wait(100);
  expect(page).toHaveBeenCalledTimes(1);
});
it("handles repeated reconnects from a middle cursor, then waits when caught up", async () => {
  const { open, writer, hub } = await serve();
  for (let i = 0; i < 3; i++) {
    const since = await latest();
    const { ws, balls } = await open(since - 2);
    await expect
      .poll(() => balls.map((b) => b.seq))
      .toEqual([since - 1, since]);
    ws.close();
    await once(ws, "close");
  }
  const { balls } = await open(await latest());
  await wait(50);
  expect(balls).toEqual([]);
  await silent.deliver("admin");
  hub.notify("unrelated");
  await wait(80);
  expect(balls).toEqual([]);
  await writer.deliver("admin");
  await expect.poll(() => balls.length).toBe(2);
});
it("recovers the final commit after publication fails and never sends a rollback", async () => {
  const { open, hub } = await serve({ reconcileMs: 80 });
  const since = await latest();
  const { balls } = await open(since);
  const warn = vi.spyOn(console, "error").mockImplementation(() => {});
  const broken = new Simulator(db, 2000, () => {
    throw Error("offline");
  });
  await broken.deliver("admin");
  await expect.poll(() => balls.length).toBe(1);
  expect(warn).toHaveBeenCalledWith("Ball notification failed", since + 1);
  await db.$executeRawUnsafe(
    'ALTER TABLE "Match" ADD CONSTRAINT fail_tick CHECK ("lastSeq" <= ' +
      (since + 1) +
      ")",
  );
  try {
    await expect(silent.deliver("admin")).rejects.toThrow();
    hub.notify("demo");
    await wait(180);
    expect(balls.map((b) => b.seq)).toEqual([since + 1]);
  } finally {
    await db.$executeRaw`ALTER TABLE "Match" DROP CONSTRAINT fail_tick`;
  }
});
it("uses Redis across instances and resubscribes after losing its dedicated connection", async () => {
  const channel = schema + ":demo";
  const { hub, open } = await serve();
  const receiver = ballBus(config.REDIS_URL, (id) => hub.notify(id), channel);
  const sender = ballBus(config.REDIS_URL, () => {}, channel);
  // Use one actual publisher and independent Redis commands for reordered signals.
  await receiver.start();

  try {
    const since = await latest();
    const { balls } = await open(since);
    await wait(60);
    await silent.deliver("admin");
    await silent.deliver("admin");
    for (const seq of [since + 2, since + 1, since + 2])
      await redis.publish(channel, String(seq));
    await expect
      .poll(() => balls.map((b) => b.seq))
      .toEqual([since + 1, since + 2]);
    const clientId = async () => {
      const clients = (await redis.sendCommand(["CLIENT", "LIST"])) as string;
      return clients
        .split("\n")
        .find((line) => line.includes("name=" + channel + ":subscriber "))
        ?.match(/^id=(\d+)/)?.[1];
    };
    const id = await clientId();
    expect(id).toBeTruthy();
    // Suppress publication before dropping the subscriber. Its ready read must see
    // the missing row even if Redis reconnects faster than a database commit.
    await silent.deliver("admin");
    await redis.sendCommand(["CLIENT", "KILL", "ID", id!]);
    await expect
      .poll(
        async () => {
          const next = await clientId();
          return !!next && next !== id;
        },
        { timeout: 5000 },
      )
      .toBe(true);
    await expect.poll(() => balls.length).toBe(3);
    await sender.start();
    const writer = new Simulator(db, 2000, sender.publish);
    await writer.deliver("admin");
    await expect.poll(() => balls.length).toBe(4);
  } finally {
    receiver.close();
    sender.close();
  }
}, 12000);
it("keeps pong responders and terminates a silent client", async () => {
  const { open, hub } = await serve({ heartbeatMs: 100 });
  const live = await open(await latest());
  const dead = await open(await latest(), { autoPong: false });
  await once(dead.ws, "close");
  expect(live.ws.readyState).toBe(WebSocket.OPEN);
  await expect.poll(() => hub.size()).toBe(1);
});
it("replays only public competition invalidations, including cross-instance settlement", async () => {
  const first = await serve();
  const second = await serve();
  const channel = schema + ":competition";
  const sender = ballBus(
    config.REDIS_URL,
    (id) => first.hub.notify(id),
    channel,
  );
  const receiver = ballBus(
    config.REDIS_URL,
    (id) => second.hub.notify(id),
    channel,
  );
  try {
    await Promise.all([sender.start(), receiver.start()]);
    // Reach a fresh first innings without resetting the log.
    const start = await readWindow(db, "demo");
    for (
      let i = 0;
      i < 24 && (await readWindow(db, "demo")).cycle === start.cycle;
      i++
    )
      await silent.deliver("admin");
    const { cycle } = await readWindow(db, "demo");
    const since = await latest();
    const user = await db.user.create({
      data: {
        name: "Viewer",
        passwordHash: await hashPassword(randomUUID()),
        email: randomUUID() + "@example.com",
      },
    });
    await submit(db, "demo", user.id, { innings: 1, over: 1, bucket: "0-5" });
    async function listen(base: string) {
      const ws = new WebSocket(
        base + "/ws?matchId=demo&updates=1&since=" + since,
      );
      const signals: unknown[] = [];
      ws.on("message", (raw) => {
        const item = JSON.parse(raw.toString());
        if (item.type !== "ball") signals.push(item);
      });
      await once(ws, "open");
      return signals;
    }
    const local = await listen(first.base);
    const remote = await listen(second.base);
    const legacy = await first.open(since);
    const writer = new Simulator(db, 2000, sender.publish, () => 0.3);
    for (let i = 0; i < 6; i++) await writer.deliver("admin");
    const expected = ["prediction_window", "leaderboard_updated"].map(
      (type) => ({ type, matchId: "demo", cycle, innings: 1, over: 1 }),
    );
    await expect.poll(() => remote).toEqual(expected);
    expect(local).toEqual(expected);
    expect(legacy.balls.map((b) => b.seq)).toEqual(
      [1, 2, 3, 4, 5, 6].map((i) => i + since),
    );
    expect((await leaderboard(db, "demo")).leaderboard[0]).toMatchObject({
      userId: user.id,
      totalPoints: 10,
    });
    const reconnect = await listen(second.base);
    await redis.publish(channel, String(since + 6));
    await expect.poll(() => reconnect).toEqual(expected);
    expect(remote).toEqual(expected);
  } finally {
    sender.close();
    receiver.close();
  }
}, 12000);
it("limits buffered bytes and gracefully closes healthy sockets", async () => {
  const slow = await serve({ maxBuffered: 1 });
  const { ws } = await slow.open(0);
  await expect.poll(() => ws.readyState).toBe(WebSocket.CLOSED);
  const good = await serve();
  const { ws: client } = await good.open(await latest());
  const closed = once(client, "close");
  await cleanup.pop()!();
  expect((await closed)[0]).toBe(1001);
});
