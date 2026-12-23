import { createApp, redisClient } from "./app.js";
import { database } from "./database.js";
import { Simulator } from "./simulator.js";
import { readConfig } from "./config.js";

const config = readConfig();
const db = database(config.DATABASE_URL);
const redis = redisClient(config.REDIS_URL);
const simulator = new Simulator(db, config.SIMULATOR_INTERVAL_MS);
let stop: (() => Promise<void>) | undefined;
let stage = "PostgreSQL";

async function close() {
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
  const server = createApp(config, db, redis, undefined, simulator).listen(
    config.PORT,
    () => {
      console.log("Listening on port", config.PORT);
      stop = simulator.start();
    },
  );
  server.once("error", () => {
    console.error("Could not listen on configured port");
    process.exitCode = 1;
    void close();
  });
  const shutdown = () => {
    const stopped = stop?.();
    server.close(async () => {
      await stopped;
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
