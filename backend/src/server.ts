import { createApp, redisClient } from "./app.js";
import { database } from "./database.js";
import { readConfig } from "./config.js";

const config = readConfig();
const db = database(config.DATABASE_URL);
const redis = redisClient(config.REDIS_URL);

async function close() {
  if (redis.isOpen) redis.destroy();
  await db.$disconnect();
}
async function start() {
  await db.$queryRaw`SELECT 1`;
  await redis.connect();
  const server = createApp(config, db, redis).listen(config.PORT, () =>
    console.log("Listening on port", config.PORT),
  );
  server.once("error", () => {
    console.error("Could not listen on configured port");
    process.exitCode = 1;
    void close();
  });
  const shutdown = () => server.close(() => void close());
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
start().catch(async () => {
  console.error("Startup failed. Check PostgreSQL and Redis settings.");
  process.exitCode = 1;
  await close();
});
