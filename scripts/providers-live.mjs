// Explicit opt-in. Read-only on match data. No retries and no provider fallback.
import process from "node:process";
import console from "node:console";
import { readConfig } from "../backend/dist/config.js";
import { redisClient } from "../backend/dist/app.js";
import { database } from "../backend/dist/database.js";
import { Quota } from "../backend/dist/quota.js";
import { ModelProvider } from "../backend/dist/ai.js";
import { moderate } from "../backend/dist/community.js";
import { ask, highlights } from "../backend/dist/facts.js";
import { commentary, summarize } from "../backend/dist/jobs.js";
import { ballView } from "../backend/dist/simulator.js";
const cfg = readConfig();
const redis = redisClient(cfg.REDIS_URL),
  db = database(cfg.DATABASE_URL),
  quota = new Quota(redis);
let release;
try {
  await redis.connect();
  release = await quota.verification();
  const rows = await db.ball.findMany({
    where: { matchId: "demo" },
    take: 3,
    orderBy: { seq: "desc" },
  });
  const closed = await db.innings.findFirstOrThrow({
    where: { matchId: "demo", endedAt: { not: null } },
    orderBy: { endedAt: "desc" },
  });
  const facts = await highlights(db, "demo", closed.cycle, closed.number);
  const stages = {
    commentary: async (ai) => {
      const lines = await commentary(ai, rows.map(ballView));
      if (!lines.length || !lines.every(Boolean)) throw Error();
      return rows.map((b, i) => [Number(b.seq), lines[i]]);
    },
    "moderation-safe": async (ai) => {
      await moderate(ai, "A cracking drive through cover!");
      return "allowed";
    },
    "moderation-abuse": async (ai) => {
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
    ask: async (ai) => {
      const result = await ask(
        db,
        "demo",
        "What is on the scoreboard right now?",
        ai,
      );
      const b = ballView(
        await db.ball.findUniqueOrThrow({
          where: {
            matchId_seq: { matchId: "demo", seq: BigInt(result.version) },
          },
        }),
      );
      if (
        !result.answer.includes(
          b.inningsComplete
            ? "0/0"
            : b.scoreboard.runs + "/" + b.scoreboard.wickets,
        )
      )
        throw Error();
      return result;
    },
    summary: async (ai) => await summarize(ai, facts),
  };
  for (const provider of ["groq", "gemini", "openrouter"]) {
    if (process.argv[2] && process.argv[2] !== provider) continue;
    const ai = new ModelProvider(
      cfg,
      globalThis.fetch,
      { quota, verify: true, maxRequests: 5 },
      provider,
    );
    if (!ai.enabled) {
      console.log(provider, "disabled");
      continue;
    }
    for (const [stage, fn] of Object.entries(stages)) {
      if (
        (provider === "openrouter" && stage.startsWith("moderation")) ||
        (process.argv[3] && process.argv[3] !== stage)
      )
        continue;
      const task = stage.split("-")[0];
      const before = ai.health().recent[task];
      let result;
      try {
        result = await fn(ai);
      } catch {
        /* report only normalized status */
      }
      const last = ai.health().recent[task];
      const ok = !!result && last !== before && last?.reason === "ok";
      console.log(
        provider,
        stage,
        ok ? "PASS" : "FAIL",
        last === before ? "circuit or unavailable" : JSON.stringify(last),
        ok ? JSON.stringify(result) : "",
      );
      if (!ok) process.exitCode = 1;
    }
  }
} catch {
  console.error("Check the database, Redis and verification lease.");
  process.exitCode = 1;
} finally {
  await release?.().catch(() => {});
  if (redis.isOpen) redis.destroy();
  await db.$disconnect();
}
