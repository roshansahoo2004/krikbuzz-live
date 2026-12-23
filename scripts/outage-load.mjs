import process from "node:process";
import { randomUUID } from "node:crypto";
import { URL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { database } from "../backend/dist/database.js";
const db = database(process.env.DATABASE_URL);
const schema = "outage_" + randomUUID().replaceAll("-", "");
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set("schema", schema);
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  AI_ENABLED: "true",
  GROQ_API_KEY: randomUUID(),
  AI_TIMEOUT_MS: "8000",
  SIMULATOR_INTERVAL_MS: "2000",
  LOCAL: "1",
  CLIENTS: "50",
  HTTP_URL: "http://127.0.0.1:4100",
  WS_URL: "ws://127.0.0.1:4100/ws",
};
await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
try {
  execFileSync(
    process.execPath,
    ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env, cwd: "backend" },
  );
  env.NODE_OPTIONS =
    "--import=" + new URL("./test-groq.mjs", import.meta.url).href;
  env.CHECK_INTERVALS = "1";
  for (const two of [false, true]) {
    if (two) {
      env.WS_URL += ",ws://127.0.0.1:4101/ws";
      env.RECONNECT = "10";
      env.FAILOVER = "1";
    }
    const run = spawnSync(process.execPath, ["scripts/ws-load-test.mjs"], {
      env,
      stdio: "inherit",
    });
    if (run.status !== 0) throw Error("Load verification failed");
  }
} finally {
  await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  await db.$disconnect();
}
