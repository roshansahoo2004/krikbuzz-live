import { createApp, redisClient } from "./app.js";
import { database } from "./database.js";
import { Simulator } from "./simulator.js";
import { readConfig } from "./config.js";
import { createServer } from "node:http";
import { attachHub, historyStore } from "./hub.js";
import { ballBus } from "./bus.js";
import { Groq } from "./ai.js";
import { Quota } from "./quota.js";
import { worker } from "./jobs.js";

const config = readConfig();
const db = database(config.DATABASE_URL);
const redis = redisClient(config.REDIS_URL);
let hub: ReturnType<typeof attachHub> | undefined;
const ai = new Groq(config, fetch, { quota: new Quota(redis) });
const schema =
  new URL(config.DATABASE_URL).searchParams.get("schema") ?? "public";
const bus = ballBus(
  config.REDIS_URL,
  (id) => hub?.notify(id),
  schema === "public" ? undefined : "krikbuzz:balls:demo:" + schema,
  (e) => hub?.update(e),
);
let stopWorker: (() => Promise<void>) | undefined;
const simulator = new Simulator(db, config.SIMULATOR_INTERVAL_MS, (ball) => {
  // Local load harness only. Measure after commit on the same monotonic clock as the clients.
  if (process.send && process.env.WS_TIMING === "1")
    process.send({
      seq: ball.seq,
      at: Number(process.hrtime.bigint() / 1000n) / 1000,
    });
  return bus.publish(ball);
});
let stop: (() => Promise<void>) | undefined;
let stage = "PostgreSQL";

async function close() {
  bus.close();
  if (redis.isOpen) redis.destroy();
  await db.$disconnect();
}
async function start() {
  console.log("Connecting to PostgreSQL");
  await db.$queryRaw`SELECT 1`;
  stage = "Redis";
  console.log("PostgreSQL ready. Connecting to Redis");
  await redis.connect();
  stage = "demo initialization";
  console.log("Redis ready. Loading simulated demo");
  await simulator.initialize();
  stage = "HTTP";
  const server = createServer(
    createApp(config, db, redis, undefined, simulator, ai, bus.announce),
  );
  hub = attachHub(server, historyStore(db), { origins: config.CORS_ORIGINS });
  void bus
    .start()
    .catch(() =>
      console.error("Pub/Sub unavailable. Reconciling from PostgreSQL."),
    );
  server.listen(config.PORT, () => {
    console.log("Listening on port", config.PORT);
    if (process.env.WS_TIMING === "1") process.send?.({ ready: true });
    stop = simulator.start();
    console.log(
      ai.enabled
        ? "Groq worker enabled"
        : "Groq disabled or missing key. Chat fails closed. Commentary jobs wait.",
    );
    stopWorker = worker(db, ai, bus.announce);
  });
  server.once("error", () => {
    console.error("Could not listen on configured port");
    process.exitCode = 1;
    void hub?.close().then(close);
  });
  const shutdown = () => {
    const stopped = stop?.();
    const drained = stopWorker?.();
    const disconnected = hub?.close();
    server.close(async () => {
      await stopped;
      await drained;
      await disconnected;
      await close();
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
start().catch(async (error) => {
  console.error(
    "Startup failed during",
    stage,
    error instanceof Error ? error.name : "Unknown error",
    error?.code ?? "",
  );
  process.exitCode = 1;
  await close();
});
