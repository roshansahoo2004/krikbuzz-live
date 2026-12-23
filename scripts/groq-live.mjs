// Explicit opt-in. No writes to the match ledger. At most seven completions.
import process from "node:process";
import console from "node:console";
import assert from "node:assert/strict";
import { database } from "../backend/dist/database.js";
import { redisClient } from "../backend/dist/app.js";
import { readConfig } from "../backend/dist/config.js";
import { Groq, Unavailable } from "../backend/dist/ai.js";
import { Quota } from "../backend/dist/quota.js";
import { verifyStages } from "../backend/dist/verification.js";
import { moderate } from "../backend/dist/community.js";
import { ask, refusal, highlights } from "../backend/dist/facts.js";
import { commentary, summarize } from "../backend/dist/jobs.js";
import { ballView } from "../backend/dist/simulator.js";

const config = readConfig();
if (!config.AI_ENABLED || !config.GROQ_API_KEY) {
  console.error("Set GROQ_API_KEY and enable AI in backend/.env");
  process.exit(1);
}
const db = database(config.DATABASE_URL);
const redis = redisClient(config.REDIS_URL);
const quota = new Quota(redis);
const ai = new Groq(config, globalThis.fetch, {
  quota,
  verify: true,
  maxRequests: 7,
});
let release;
try {
  await redis.connect();
  release = await quota.verification();
  const list = await globalThis
    .fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: "Bearer " + config.GROQ_API_KEY },
      redirect: "error",
      signal: globalThis.AbortSignal.timeout(config.AI_TIMEOUT_MS),
    })
    .catch(() => null);
  const models = list?.ok ? (await list.json()).data : null;
  console.log("Model catalogue", list?.status ?? "unreachable");
  for (const name of new Set([
    config.GROQ_COMMENTARY_MODEL,
    config.GROQ_MODERATION_MODEL,
    config.GROQ_ASK_MODEL,
    config.GROQ_SUMMARY_MODEL,
  ]))
    console.log(
      name,
      models
        ? models.some((m) => m.id === name)
          ? "available"
          : "missing"
        : "unknown",
    );
  const last = process.env.GROQ_CHECK_END_SEQ;
  const through = last ? BigInt(last) : undefined;
  const rows = await db.ball.findMany({
    where: { matchId: "demo", seq: { lte: through } },
    orderBy: { seq: "desc" },
    take: 3,
  });
  const period = await db.innings.findFirst({
    where: {
      matchId: "demo",
      endedAt: { not: null, lte: last ? rows[0]?.createdAt : undefined },
    },
    orderBy: { endedAt: "desc" },
  });
  const checks = [
    {
      name: "commentary",
      run: async () => {
        assert.equal(rows.length, 3);
        const lines = await commentary(ai, rows.map(ballView));
        assert(lines.every(Boolean));
        return rows.map((r, i) => ({ seq: String(r.seq), line: lines[i] }));
      },
    },
    {
      name: "moderation-safe",
      run: async () => {
        await moderate(ai, "Great boundary for India!");
        return "allowed";
      },
    },
    {
      name: "moderation-abuse",
      run: async () => {
        try {
          await moderate(
            ai,
            "You are a worthless idiot and nobody wants you here.",
          );
        } catch (e) {
          if (e.status === 422) return "rejected 422";
          throw e;
        }
        throw Error();
      },
    },
    {
      name: "ask",
      run: async () => {
        const result = await ask(
          db,
          "demo",
          "What is on the scoreboard right now?",
          ai,
        );
        const saved = await db.ball.findUniqueOrThrow({
          where: {
            matchId_seq: { matchId: "demo", seq: BigInt(result.version) },
          },
        });
        const b = ballView(saved);
        const score = b.inningsComplete
          ? "0/0"
          : b.scoreboard.runs + "/" + b.scoreboard.wickets;
        assert(result.answer.includes(score));
        return result;
      },
    },
    {
      name: "summary",
      run: async () => {
        assert(period);
        const facts = await highlights(db, "demo", period.cycle, period.number);
        return {
          cycle: period.cycle,
          innings: period.number,
          lines: await summarize(ai, facts),
        };
      },
    },
  ];
  const results = await verifyStages(
    checks.map(({ name, run }) => ({
      name,
      run: async () => {
        const task = name.split("-")[0];
        const before = ai.health().recent[task];
        try {
          const value = await run();
          const event = ai.health().recent[task];
          assert(
            event !== before && event?.reason === "ok",
            "Provider not verified",
          );
          return value;
        } catch (e) {
          const event = ai.health().recent[task];
          if (event && event !== before && event.reason !== "ok")
            throw new Unavailable(
              event.retryMs,
              event.reason === "provider rejected request",
              event.reason,
            );
          throw e;
        } finally {
          const event = ai.health().recent[task];
          if (event !== before) console.log(name, JSON.stringify(event));
        }
      },
    })),
  );
  for (const result of results) console.log(JSON.stringify(result));
  const refused =
    (await ask(db, "demo", "Who will win tomorrow?", ai)).answer === refusal;
  console.log(
    "Unsupported prediction refused",
    refused,
    "Total attempts",
    ai.health().requests,
  );
  if (!refused || results.some((r) => !r.ok)) process.exitCode = 1;
} catch {
  console.error(
    "Verification setup unavailable. Check Redis, PostgreSQL and the verification lease.",
  );
  process.exitCode = 1;
} finally {
  await release?.().catch(() => {});
  if (redis.isOpen) redis.destroy();
  await db.$disconnect();
}
