import { z } from "zod";
import type { State } from "./cricket.js";
import type {
  Bucket,
  Prisma,
  Prediction,
  PrismaClient,
} from "./generated/prisma/client.js";
import { HttpError } from "./errors.js";

export const buckets = ["0-5", "6-10", "11+"] as const;
const codes = ["LOW", "MEDIUM", "HIGH"] as const;
type PickBucket = (typeof buckets)[number];
const label = (code: Bucket) => buckets[codes.indexOf(code)]!;
export function actualBucket(runs: number): PickBucket {
  if (!Number.isSafeInteger(runs) || runs < 0)
    throw new RangeError("Invalid over total");
  return runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
}
export function pointsFor(bucket: PickBucket, runs: number) {
  const index = buckets.indexOf(bucket);
  if (index < 0) throw new RangeError("Unknown bucket");
  const distance = Math.abs(index - buckets.indexOf(actualBucket(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
export function eligibleOver(state: Pick<State, "attempts" | "legalBalls">) {
  const over =
    Math.floor(state.legalBalls / 6) + 1 + Number(state.attempts > 0);
  return over > 20 ? null : over;
}

type Target = { matchId: string; cycle: number; innings: number; over: number };
export async function settleOver(
  tx: Prisma.TransactionClient,
  target: Target,
  runs: number,
  ended: boolean,
  now: Date,
) {
  const { matchId, cycle, innings, over } = target;
  // One set-based update irrespective of the number of participants.
  await tx.$executeRaw`
 UPDATE "Prediction" SET "actualRuns"=${runs}, "status"='SETTLED',"settledAt"=${now},
 "points"= CASE "bucket" WHEN '0-5' THEN ${pointsFor("0-5", runs)}::int
 WHEN '6-10' THEN ${pointsFor("6-10", runs)}::int ELSE ${pointsFor("11+", runs)}::int END
 WHERE "matchId"=${matchId} AND "cycle"=${cycle} AND "innings"=${innings}
 AND "over"=${over} AND "status"='PENDING'`;
  if (ended)
    await tx.prediction.updateMany({
      where: { matchId, cycle, innings, over: { gt: over }, status: "PENDING" },
      data: { status: "VOID", settledAt: now },
    });
}

const cycleNumber = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.int32().positive());
export const cycleQuery = z.strictObject({ cycle: cycleNumber.optional() });
export const entry = z.strictObject({
  innings: z.int().min(1).max(2),
  over: z.int().min(1).max(20),
  bucket: z.enum(buckets),
});
export function predictionView(row: Prediction) {
  const {
    cycle,
    innings,
    over,
    status,
    points,
    actualRuns,
    createdAt,
    settledAt,
  } = row;
  return {
    cycle,
    innings,
    over,
    bucket: label(row.bucket),
    status,
    points,
    actualRuns,
    actualBucket: actualRuns === null ? null : actualBucket(actualRuns),
    createdAt,
    settledAt,
  };
}
type Current = { state: State; nextDueAt: Date; serverTime: Date };
function checked(match: Current | undefined) {
  if (!match) throw new HttpError(404, "Match not found");
  if (!match.state) throw new HttpError(409, "Match unavailable");
  return match;
}
export async function submit(
  db: PrismaClient,
  matchId: string,
  userId: string,
  input: z.infer<typeof entry>,
  cycleHeader?: string,
) {
  const expected = cycleNumber.optional().parse(cycleHeader);
  return db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<
        Current[]
      >`SELECT "state","nextDueAt",clock_timestamp() AS "serverTime" FROM "Match" WHERE id=${matchId} FOR UPDATE`;
      const { state } = checked(row);
      const { cycle, innings } = state;
      const { over, bucket } = input;
      if (
        (expected !== undefined && cycle !== expected) ||
        innings !== input.innings ||
        eligibleOver(state) !== over
      )
        throw new HttpError(
          409,
          "Prediction window changed. Choose the current open over.",
        );
      const target = { matchId, cycle, innings, over };
      const active = await tx.innings.findFirst({
        where: {
          matchId,
          cycle,
          number: innings,
          endedAt: null,
          matchCycle: { endedAt: null },
        },
        select: { number: true },
      });
      if (
        !active ||
        (await tx.ball.findFirst({ where: target, select: { seq: true } }))
      )
        throw new HttpError(409, "Over locked or innings closed");
      // INSERT ... ON CONFLICT DO NOTHING uses the composite key as the final arbiter.
      const [created] = await tx.prediction.createManyAndReturn({
        data: [{ ...target, userId, bucket: codes[buckets.indexOf(bucket)]! }],
        skipDuplicates: true,
      });
      if (!created)
        throw new HttpError(409, "You already predicted this over.");
      return predictionView(created);
    },
    { isolationLevel: "ReadCommitted" },
  );
}
export async function readWindow(
  db: PrismaClient,
  id: string,
  userId?: string,
) {
  return db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<
        Current[]
      >`SELECT "state","nextDueAt",clock_timestamp() AS "serverTime" FROM "Match" WHERE id=${id}`;
      const { state, serverTime, nextDueAt } = checked(row);
      const { cycle, innings, battingTeam } = state;
      const over = eligibleOver(state);
      const prediction =
        userId && over
          ? await tx.prediction.findUnique({
              where: {
                userId_matchId_cycle_innings_over: {
                  userId,
                  matchId: id,
                  cycle,
                  innings,
                  over,
                },
              },
            })
          : null;
      return {
        cycle,
        innings,
        battingTeam,
        over,
        open: over !== null,
        serverTime,
        nextDueAt,
        prediction: prediction ? predictionView(prediction) : null,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
export async function resolveCycle(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycle?: number,
) {
  const found = await tx.matchCycle.findFirst({
    where: cycle ? { matchId, cycle } : { matchId, endedAt: null },
    select: { cycle: true },
  });
  if (!found) throw new HttpError(404, "Match or cycle not found");
  return found.cycle;
}
export function personal(
  db: PrismaClient,
  matchId: string,
  userId: string,
  requested?: number,
) {
  return db.$transaction(
    async (tx) => {
      const cycle = await resolveCycle(tx, matchId, requested);
      const records = await tx.prediction.findMany({
        where: { matchId, userId, cycle },
        orderBy: [{ innings: "desc" }, { over: "desc" }],
        take: 40,
      });
      return {
        cycle,
        predictions: records.map(predictionView),
        totalPoints: records.reduce((sum, item) => sum + item.points, 0),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
type Standing = {
  userId: string;
  name: string;
  totalPoints: number;
  correct: number;
  adjacent: number;
  incorrect: number;
  settled: number;
};
export function leaderboard(
  db: PrismaClient,
  matchId: string,
  requested?: number,
) {
  return db.$transaction(
    async (tx) => {
      const cycle = await resolveCycle(tx, matchId, requested);
      const rows = await tx.$queryRaw<Standing[]>`
 SELECT p."userId",u.name,sum(p.points)::int AS "totalPoints",count(*)::int AS settled,
 (count(*) FILTER (WHERE p.points=10))::int AS correct,
 (count(*) FILTER (WHERE p.points=3))::int AS adjacent,
 (count(*) FILTER (WHERE p.points=0))::int AS incorrect
 FROM "Prediction" p JOIN "User" u ON p."userId"=u.id
 WHERE p."matchId"=${matchId} AND p.cycle=${cycle} AND p.status='SETTLED'
 GROUP BY p."userId",u.name ORDER BY "totalPoints" DESC,correct DESC,settled DESC,p."userId" ASC`;
      return {
        cycle,
        leaderboard: rows.map((row, i) => ({ rank: i + 1, ...row })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
