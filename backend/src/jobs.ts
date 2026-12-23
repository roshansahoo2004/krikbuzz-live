import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { Unavailable, type Provider } from "./ai.js";
import type { Announce, Update } from "./bus.js";
import type { PrismaClient, AiJob } from "./generated/prisma/client.js";
import { ballView, type CommittedBall } from "./simulator.js";
import { highlights } from "./facts.js";

// Only these verified fragments can reach the feed. Groq composes each line
// by selecting a delivery clause and a closing clause independently.
function clauses(b: CommittedBall) {
  const { batter, bowler, batRuns: r, wicket, extras, scoreboard: s } = b;
  const score = s.battingTeam + " " + s.runs + "/" + s.wickets;
  const play = wicket
    ? [
        batter + " is out " + wicket.kind + ".",
        "WICKET! " +
          bowler +
          " dismisses " +
          batter +
          " (" +
          wicket.kind +
          ").",
      ]
    : extras.wides
      ? [
          "Wide from " + bowler + ", " + extras.wides + " added.",
          "Wide! " + extras.wides + " added to extras.",
        ]
      : extras.noBalls
        ? [
            "No-ball from " + bowler + ", " + r + " off the bat.",
            "No-ball! " + b.totalRuns + " in total.",
          ]
        : !r
          ? ["Dot ball from " + bowler + ".", batter + " adds no runs."]
          : [
              batter + " adds " + r + ".",
              r === 6
                ? "SIX from " + batter + "!"
                : r === 4
                  ? "FOUR from " + batter + "!"
                  : r + " off the bat for " + batter + ".",
            ];
  const close = [score + ".", score + " after " + s.overs + " overs."];
  if (!b.isLegal)
    close.push("The legal ball count stays at " + s.legalBalls + ".");
  // Z explains an extra on illegal balls, otherwise it can describe a chase.
  else if (s.runsRequired !== null && !b.inningsComplete)
    close.push(s.runsRequired + " needed from " + s.ballsRemaining + ".");
  return { play, close };
}
export async function commentary(ai: Provider, balls: CommittedBall[]) {
  // One constrained letter pair per sequence instead of echoing full
  // sentences. Only verified strings from this delivery can be rendered.
  const shape: Record<string, z.ZodType<string>> = {};
  const options: Record<string, ReturnType<typeof clauses>> = {};
  for (const b of balls) {
    const c = (options[b.seq] = clauses(b));
    shape[b.seq] = z.enum(
      c.play.flatMap((_, p) => c.close.map((_, q) => "AB"[p]! + "XYZ"[q]!)),
    );
  }
  const result = await ai.run(
    "commentary",
    'Return JSON mapping each sequence to one code. First letter selects play (A,B), second selects close (X,Y,Z) in array order. Example: {"1":"BX"}. Vary wording, highlight wickets and chase.',
    options,
    z.strictObject(shape),
  );
  const records = z.record(z.string(), z.unknown()).safeParse(result);
  return balls.map((b) => {
    const row = shape[b.seq]!.safeParse(
      records.success ? records.data[b.seq] : null,
    );
    if (!row.success) return null;
    const { play, close } = options[b.seq]!;
    return (
      play["AB".indexOf(row.data[0]!)] +
      " " +
      close["XYZ".indexOf(row.data[1]!)]
    );
  });
}
export async function summarize(
  ai: Provider,
  facts: Awaited<ReturnType<typeof highlights>>,
) {
  const options = z.strictObject({
    opening: z.enum([facts.score, "Innings complete. " + facts.score]),
    second: z.enum(["batting", "bowling", "over"]),
    third: z.enum(["batting", "bowling", "over"]),
  });
  const plan = options.parse(
    await ai.run(
      "summary",
      "Cricket recap. Choose an opening and the two most significant different highlight keys in order.",
      { batting: facts.batting, bowling: facts.bowling, over: facts.over },
      options,
    ),
  );
  if (plan.second === plan.third) throw Error("Repeated highlight");
  return [plan.opening, facts[plan.second], facts[plan.third]];
}

// Promote at most one batch per quota preflight. Preserve the original time
// so overflow also competes for the oldest slot. Promotion is crash-safe.
async function promote(db: PrismaClient) {
  await db.$executeRaw`
 WITH fresh AS (
   SELECT seq FROM "Ball" WHERE "matchId"='demo' AND deferred
    AND seq>(SELECT "lastSeq"-16 FROM "Match" WHERE id='demo')
    ORDER BY seq DESC LIMIT 5 FOR UPDATE SKIP LOCKED
 ), aged AS (
   SELECT seq FROM "Ball" WHERE "matchId"='demo' AND deferred
    AND NOT EXISTS(SELECT 1 FROM "AiJob" WHERE status='pending' AND kind='commentary' AND "matchId"='demo' OFFSET 127)
    ORDER BY seq LIMIT (SELECT 6-count(*) FROM fresh) FOR UPDATE SKIP LOCKED
 ), moved AS (
   UPDATE "Ball" SET deferred=false WHERE "matchId"='demo'
   AND seq IN (SELECT seq FROM fresh UNION SELECT seq FROM aged)
   RETURNING "matchId",seq,"createdAt"
 )
 INSERT INTO "AiJob" ("matchId",seq,kind,"dueAt")
 SELECT "matchId",seq,'commentary',"createdAt" FROM moved ON CONFLICT DO NOTHING`;
}
async function claim(db: PrismaClient, kind: string, waitMs: number) {
  const lease = randomUUID();
  // Commit the claim immediately. dueAt doubles as lease expiry after a crash.
  return db.$queryRaw<AiJob[]>`
 WITH oldest AS MATERIALIZED (
 SELECT seq,"dueAt" FROM "AiJob"
 WHERE status='pending' AND kind=${kind} AND "matchId"='demo' AND "dueAt"<=now()
 ORDER BY "dueAt" LIMIT 6
 ), batch AS (
 SELECT "matchId",seq,kind FROM "AiJob"
 WHERE status='pending' AND kind=${kind} AND "matchId"='demo' AND "dueAt"<=now()
 AND (SELECT count(*)=6 OR min("dueAt")<=now()-${waitMs}*interval '1 millisecond' FROM oldest)
 AND (seq IN (SELECT seq FROM oldest) OR seq>(SELECT "lastSeq"-16 FROM "Match" WHERE id='demo'))
 ORDER BY (kind='commentary' AND seq=(SELECT seq FROM oldest ORDER BY "dueAt",seq LIMIT 1)) DESC,seq DESC
 LIMIT ${kind === "summary" ? 1 : 6} FOR UPDATE SKIP LOCKED)
 UPDATE "AiJob" j SET lease=${lease}::uuid,"dueAt"=now()+interval '60 seconds'
 FROM batch b WHERE (j."matchId",j.seq,j.kind)=(b."matchId",b.seq,b.kind)
 RETURNING j.*`;
}

async function finish(
  db: PrismaClient,
  job: AiJob,
  update?: Update,
  error?: unknown,
) {
  const { seq, matchId, kind, lease } = job;
  if (!update) {
    const outage =
      error instanceof Unavailable &&
      ["timeout", "network", "provider transient"].includes(error.reason);
    const delay = outage
      ? 30000
      : error instanceof Unavailable
        ? error.delay
        : 0;
    // Configuration failures open the provider circuit, without consuming
    // every queued job. Only repeated invalid generation exhausts item retries.
    const attempts =
      job.attempts +
      Number(
        !delay ||
          (error instanceof Unavailable && error.reason === "invalid schema"),
      );
    const failed = attempts >= 6;
    const retry = Math.max(delay, 1000 * 2 ** attempts) + Math.random() * 1000;
    await db.$executeRaw`UPDATE "AiJob" SET lease=NULL,status=${failed ? "failed" : "pending"},attempts=${attempts},
 "dueAt"=clock_timestamp()+${retry}*interval '1 millisecond'
 WHERE "matchId"=${matchId} AND seq=${seq} AND kind=${kind} AND lease=${lease}::uuid`;
    return false;
  }
  return db.$transaction(async (tx) => {
    // A worker that lost its lease cannot overwrite a successor's result.
    const saved = await tx.aiJob.updateMany({
      where: { seq, matchId, kind, lease, status: "pending" },
      data: { status: "done", lease: null },
    });
    if (!saved.count) return false;
    if (update.type === "summary")
      await tx.innings.update({
        where: {
          matchId_cycle_number: {
            matchId,
            cycle: update.cycle,
            number: update.innings,
          },
        },
        data: { summary: update.highlights },
      });
    else if (update.type === "commentary")
      await tx.ball.update({
        where: { matchId_seq: { matchId, seq } },
        data: { commentary: update.commentary },
      });
    return true;
  });
}
export async function processJobs(
  db: PrismaClient,
  ai: Provider,
  announce: Announce,
  batchWait = 7000,
) {
  if (!ai.enabled) return 0;
  let jobs =
    ((await ai.ready?.("summary")) ?? ai.available?.("summary")) === false
      ? []
      : await claim(db, "summary", 0);
  if (
    !jobs.length &&
    ((await ai.ready?.("commentary")) ?? ai.available?.("commentary")) !== false
  ) {
    await promote(db);
    jobs = await claim(db, "commentary", batchWait);
  }
  if (!jobs.length) return 0;
  const updates: Update[] = [];
  let failure: unknown;
  try {
    const rows = await db.ball.findMany({
      where: { matchId: "demo", seq: { in: jobs.map((j) => j.seq) } },
      orderBy: { seq: "asc" },
    });
    const balls = rows.map(ballView);
    const { matchId, cycle, innings, scoreboard } = balls[0]!;
    if (jobs[0]!.kind === "summary") {
      const facts = await highlights(db, matchId, cycle, innings);
      updates.push({
        type: "summary",
        matchId,
        cycle,
        innings,
        battingTeam: scoreboard.battingTeam,
        highlights: await summarize(ai, facts),
        source: "ai",
      });
    } else {
      const lines = await commentary(ai, balls);
      balls.forEach((b, i) => {
        const line = lines[i];
        if (line)
          updates.push({
            type: "commentary",
            matchId,
            seq: b.seq,
            commentary: line,
            source: "ai",
          });
      });
    }
  } catch (e) {
    failure = e;
  }
  for (const job of jobs) {
    const event = updates.find(
      (e) =>
        e.type === "summary" ||
        (e.type === "commentary" && BigInt(e.seq) === job.seq),
    );
    if ((await finish(db, job, event, failure)) && event) announce(event);
  }
  return jobs.length;
}
export function worker(db: PrismaClient, ai: Provider, announce: Announce) {
  const abort = new AbortController();
  const loop = (async () => {
    while (ai.enabled && !abort.signal.aborted) {
      try {
        await processJobs(db, ai, announce);
      } catch {
        console.error("AI worker interrupted, jobs recover on lease expiry");
      }
      await sleep(1000, undefined, { signal: abort.signal }).catch(() => {});
    }
  })();
  return () => {
    abort.abort();
    return loop;
  };
}
