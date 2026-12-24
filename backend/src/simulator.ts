import { setTimeout as wait } from "node:timers/promises";
import { settleOver } from "./predictions.js";
import type {
  Ball,
  Match,
  PrismaClient,
  Prisma,
} from "./generated/prisma/client.js";
import {
  currentAttack,
  draw,
  lineup,
  score,
  scoreboard,
  startInnings,
  teams,
  type State,
} from "./cricket.js";

export function sequence(value: bigint) {
  const seq = Number(value);
  if (!Number.isSafeInteger(seq) || seq < 0)
    throw new RangeError("Invalid delivery sequence");
  return seq;
}

function activeState(match: Pick<Match, "state">) {
  const state = match.state as State | null;
  if (!state) throw new Error("Missing match state");
  return currentAttack(state);
}

export function matchView(match: Match) {
  const state = activeState(match);
  return {
    id: match.id,
    simulated: true,
    teams,
    status: "LIVE",
    cycle: state.cycle,
    innings: state.innings,
    lastSeq: sequence(match.lastSeq),
    attempts: state.attempts,
    overRuns: state.overRuns,
    scoreboard: scoreboard(state),
    ...lineup(state),
    previousResult: state.previousResult,
  };
}

export function ballView(ball: Ball) {
  const snapshot = ball.snapshot as ReturnType<typeof score>["snapshot"] | null;
  if (!snapshot) throw new Error("Missing delivery snapshot");
  const team = snapshot.scoreboard;
  const outcome = ball.wicketKind
    ? ball.striker + " out " + ball.wicketKind
    : ball.wides
      ? ball.wides + " wide" + (ball.wides === 1 ? "" : "s")
      : ball.noBalls
        ? "No-ball, " + ball.batRuns + " off the bat"
        : ball.batRuns === 0
          ? "Dot ball"
          : ball.striker + " scores " + ball.batRuns;
  const {
    matchId,
    cycle,
    innings,
    over,
    delivery,
    nonStriker,
    bowler,
    batRuns,
    wides,
    noBalls,
    isLegal,
  } = ball;
  return {
    type: "ball" as const,
    simulated: true,
    seq: sequence(ball.seq),
    matchId,
    cycle,
    innings,
    over,
    delivery,
    batter: ball.striker,
    nonStriker,
    bowler,
    batRuns,
    extras: { wides, noBalls, total: wides + noBalls },
    totalRuns: batRuns + wides + noBalls,
    wicket: ball.wicketKind
      ? { kind: ball.wicketKind, batter: ball.dismissedBatter }
      : null,
    isLegal,
    ...snapshot,
    commentary:
      ball.commentary ??
      outcome +
        ". " +
        team.battingTeam +
        " " +
        team.runs +
        "/" +
        team.wickets +
        ".",
    source: ball.commentary ? ("ai" as const) : ("fallback" as const),
    timestamp: ball.createdAt.toISOString(),
  };
}

export type CommittedBall = ReturnType<typeof ballView>;
export type Publish = (event: CommittedBall) => void | Promise<void>;

async function openInnings(
  tx: Prisma.TransactionClient,
  state: State,
  startedAt: Date,
) {
  const { cycle, innings: number, battingTeam, bowlingTeam } = state;
  const matchId = "demo";
  if (number === 1)
    await tx.matchCycle.create({ data: { matchId, cycle, startedAt } });
  await tx.innings.create({
    data: { matchId, cycle, number, battingTeam, bowlingTeam, startedAt },
  });
}

export class Simulator {
  constructor(
    private db: PrismaClient,
    private intervalMs: number,
    private publish?: Publish,
    private random: () => number = Math.random,
  ) {}

  async initialize() {
    // The insert and both dependent records become visible together.
    await this.db.$transaction(async (tx) => {
      const initial = startInnings();
      const created = await tx.match.createMany({
        data: [
          { id: "demo", teamA: "India", teamB: "Australia", state: initial },
        ],
        skipDuplicates: true,
      });
      const match = await tx.match.findUniqueOrThrow({ where: { id: "demo" } });
      if (created.count) await openInnings(tx, initial, match.createdAt);
      else matchView(match);
    });
  }

  async deliver(mode: "scheduled" | "admin") {
    const event = await this.db.$transaction(
      async (tx) => {
        const matchId = "demo";
        // Avoid locking against predictions or downloading the score on early polls.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Match" WHERE id = 'demo'
          AND (${mode === "admin"} OR "nextDueAt" <= clock_timestamp()) FOR UPDATE`;
        if (!locked.length && mode === "scheduled") return null;
        // Re-read the deadline and database time AFTER acquiring the shared writer lock.
        const [clock] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AS now`;
        const now = clock!.now;
        const match = await tx.match.findUniqueOrThrow({
          where: { id: matchId },
        });
        if (mode === "scheduled" && match.nextDueAt > now) return null;
        const state = activeState(match);
        const { cycle, innings: number } = state;
        await tx.innings.findFirstOrThrow({
          where: {
            matchId,
            cycle,
            number,
            endedAt: null,
            battingTeam: state.battingTeam,
            bowlingTeam: state.bowlingTeam,
            matchCycle: { endedAt: null },
          },
        });
        const seq = match.lastSeq + 1n;
        sequence(seq);
        const { ball, snapshot, next } = score(
          state,
          draw(state.freeHit, this.random),
        );
        // When inference falls behind, the ball itself is the durable outbox.
        // Check at most 128 pending rows, without counting the full backlog.
        const [queue] = await tx.$queryRaw<{ full: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM "AiJob" WHERE status='pending'
            AND kind='commentary' AND "matchId"=${matchId} OFFSET 127) AS full`;
        const deferred = queue!.full;
        const saved = await tx.ball.create({
          data: { matchId, seq, ...ball, snapshot, createdAt: now, deferred },
        });
        // The outbox and delivery commit together. No network calls under the match lock.
        const kinds = deferred ? [] : ["commentary"];
        if (snapshot.inningsComplete) kinds.push("summary");
        if (kinds.length)
          await tx.aiJob.createMany({
            data: kinds.map((kind) => ({ matchId, seq, kind, dueAt: now })),
          });
        if (snapshot.overComplete || snapshot.inningsComplete) {
          await settleOver(
            tx,
            { matchId, cycle, innings: number, over: ball.over },
            snapshot.overRuns,
            snapshot.inningsComplete,
            now,
          );
        }
        if (snapshot.inningsComplete) {
          await tx.innings.update({
            where: { matchId_cycle_number: { matchId, cycle, number } },
            data: { endedAt: now },
          });
          if (snapshot.matchComplete)
            await tx.matchCycle.update({
              where: { matchId_cycle: { matchId, cycle } },
              data: { endedAt: now },
            });
          await openInnings(tx, next, now);
        }
        await tx.match.update({
          where: { id: matchId },
          data: {
            state: next,
            lastSeq: seq,
            nextDueAt: new Date(now.getTime() + this.intervalMs),
          },
        });
        return ballView(saved);
      },
      { isolationLevel: "ReadCommitted" },
    );
    if (event && this.publish) {
      // A failed notifier cannot undo a commit or cause an admin retry.
      void Promise.resolve()
        .then(() => this.publish?.(event))
        .catch(() => console.error("Ball notification failed", event.seq));
    }
    return event;
  }

  start() {
    const stop = new AbortController();
    const work = (async () => {
      while (!stop.signal.aborted) {
        try {
          await this.deliver("scheduled");
        } catch (error) {
          console.error(
            "Simulator tick failed",
            error instanceof Error ? error.name : "Unknown error",
          );
        }
        if (!stop.signal.aborted)
          await wait(Math.min(150, this.intervalMs / 2), undefined, {
            signal: stop.signal,
          }).catch(() => {});
      }
    })();
    return async () => {
      stop.abort();
      await work;
    };
  }
}
