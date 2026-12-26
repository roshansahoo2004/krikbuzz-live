import console from "node:console";
import process from "node:process";
import { randomUUID, randomBytes } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { Simulator, ballView } from "../backend/dist/simulator.js";
import { URL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { database } from "../backend/dist/database.js";
const db = database(process.env.DATABASE_URL);
const baseline = process.argv.includes("--baseline");
const schema =
  (baseline ? "browser_" : "outage_") + randomUUID().replaceAll("-", "");
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set("schema", schema);
const vapid = generateVAPIDKeys();
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  AI_ENABLED: "true",
  GROQ_API_KEY: randomUUID(),
  AI_TIMEOUT_MS: "8000",
  SIMULATOR_INTERVAL_MS: "2000",
  LOCAL: "1",
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  VAPID_SUBJECT: "mailto:testing@example.org",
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
  const testDb = database(url.href);
  try {
    const writer = new Simulator(testDb, 2000, undefined, () => 0.09);
    await writer.initialize();
    const user = await testDb.user.create({
      data: {
        email: randomUUID() + "@example.org",
        name: "Load",
        passwordHash: randomUUID(),
      },
    });
    const device = baseline
      ? null
      : await testDb.pushDevice.create({
          data: {
            userId: user.id,
            endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
            auth: randomBytes(16).toString("base64url"),
            p256dh: generateVAPIDKeys().publicKey,
            team: "ALL",
            lastSeq: 0n,
          },
        });
    for (const two of [false, true]) {
      const match = await testDb.match.findUniqueOrThrow({
        where: { id: "demo" },
      });
      if (device)
        await testDb.pushDevice.update({
          where: { id: device.id },
          data: {
            lastSeq: match.lastSeq,
            attempts: 0,
            pending: null,
            lease: null,
            dueAt: new Date(0),
          },
        });
      if (!(await writer.deliver("admin")).wicket)
        await writer.deliver("admin");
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
      const rows = await testDb.ball.findMany({
        where: { seq: { gt: match.lastSeq } },
      });
      if (baseline) {
        if (!rows.some((row) => row.commentary))
          throw Error("Controlled provider did not process deliveries");
        console.log(
          "Baseline AI updates",
          rows.filter((row) => row.commentary).length,
        );
        continue;
      }
      if (!device) throw Error("Missing push device");
      if (
        !rows.every(
          (row) =>
            !row.commentary &&
            row.snapshot.detail &&
            ballView(row).commentary.length > 35,
        )
      )
        throw Error("Missing detailed fallback");
      console.log(
        "Verified local commentary on",
        rows.length,
        "committed deliveries",
        ballView(rows[0]).commentary,
      );
      const after = await testDb.pushDevice.findUniqueOrThrow({
        where: { id: device.id },
      });
      if (after.attempts === 0 && after.lastSeq === match.lastSeq)
        throw Error("Push worker did not claim a wicket");
    }
  } finally {
    await testDb.$disconnect();
  }
} finally {
  await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  await db.$disconnect();
}
