import { squads } from "./roster.js";

export const teams = [
  { id: "IND", name: "India" },
  { id: "AUS", name: "Australia" },
] as const;
type Runs = 0 | 1 | 2 | 3 | 4 | 6;
export type Outcome =
  | { kind: "legal" | "noBall"; runs: Runs }
  | { kind: "wide"; completed: 0 | 1 | 2 | 3 }
  | { kind: "wicket"; dismissal: "BOWLED" | "LBW" };

type Result = {
  cycle: number;
  winner: string | null;
  margin: number;
  by: "runs" | "wickets" | "tie";
};
export const bowlingFigures = (player: string) => ({
  player,
  runs: 0,
  legalBalls: 0,
  wickets: 0,
});
const overs = (balls: number) => Math.floor(balls / 6) + "." + (balls % 6);
const rate = (runs: number, balls: number, factor = 6) =>
  balls ? (runs * factor) / balls : 0;

export function startInnings(
  cycle = 1,
  target: number | null = null,
  previousResult: Result | null = null,
) {
  const innings = target === null ? 1 : 2;
  const battingTeam = innings === 1 ? "IND" : "AUS";
  const bowlingTeam = innings === 1 ? "AUS" : "IND";
  const batters = squads[battingTeam];
  const attack = squads[bowlingTeam].filter((p) => p.bowls);
  return {
    cycle,
    innings,
    battingTeam,
    bowlingTeam,
    target,
    previousResult,
    runs: 0,
    batRuns: 0,
    wides: 0,
    noBalls: 0,
    wickets: 0,
    legalBalls: 0,
    attempts: 0,
    overRuns: 0,
    freeHit: false,
    striker: batters[0]!.id,
    nonStriker: batters[1]!.id,
    bowler: attack[0]!.id,
    batting: batters.map(({ id }) => ({
      player: id,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
    })),
    bowling: attack.map((p) => bowlingFigures(p.id)),
  };
}
export type State = ReturnType<typeof startInnings> & { wicketScore?: number };

// An in-progress legacy innings may have Wade in the first rotation slot.
// Relieve him on the next delivery without transferring any of his figures.
export function currentAttack(s: State): State {
  if (s.bowling[0]?.player !== "AUS-7") return s;
  const first = s.bowling[0];
  const replacement = squads.AUS.find((p) => p.bowls)!.id;
  const bowling = [bowlingFigures(replacement), ...s.bowling.slice(1)];
  if (first.legalBalls || first.runs || first.wickets) bowling.push(first);
  return {
    ...s,
    bowling,
    bowler: s.bowler === first.player ? replacement : s.bowler,
  };
}

export function scoreboard(s: State) {
  const ballsRemaining = 120 - s.legalBalls;
  const runsRequired =
    s.target === null ? null : Math.max(0, s.target - s.runs);
  return {
    battingTeam: s.battingTeam,
    bowlingTeam: s.bowlingTeam,
    runs: s.runs,
    batRuns: s.batRuns,
    extras: { wides: s.wides, noBalls: s.noBalls, total: s.wides + s.noBalls },
    wickets: s.wickets,
    overs: overs(s.legalBalls),
    legalBalls: s.legalBalls,
    runRate: rate(s.runs, s.legalBalls),
    target: s.target,
    runsRequired,
    ballsRemaining,
    requiredRunRate:
      runsRequired === null ||
      (!ballsRemaining && runsRequired > 0) ||
      s.wickets === 10
        ? null
        : rate(runsRequired, ballsRemaining),
    freeHit: s.freeHit,
  };
}
export function lineup(s: State) {
  return {
    striker: s.striker,
    nonStriker: s.nonStriker,
    bowler: s.bowler,
    batting: s.batting.map((b) => ({
      ...b,
      strikeRate: rate(b.runs, b.balls, 100),
    })),
    bowling: s.bowling.map((b) => ({
      ...b,
      overs: overs(b.legalBalls),
      economy: rate(b.runs, b.legalBalls),
    })),
  };
}

export function draw(freeHit: boolean, random: () => number): Outcome {
  const n = random();
  if (n < 0.045) return { kind: "wide", completed: random() < 0.1 ? 1 : 0 };
  if (n < 0.08) return { kind: "noBall", runs: random() < 0.5 ? 0 : 1 };
  if (n < 0.14 && !freeHit)
    return { kind: "wicket", dismissal: n < 0.11 ? "BOWLED" : "LBW" };
  if (n < 0.4) return { kind: "legal", runs: 0 };
  if (n < 0.72) return { kind: "legal", runs: 1 };
  if (n < 0.83) return { kind: "legal", runs: 2 };
  if (n < 0.85) return { kind: "legal", runs: 3 };
  if (n < 0.95) return { kind: "legal", runs: 4 };
  return { kind: "legal", runs: 6 };
}

function resultFor(s: State): Result {
  if (s.target === null) throw new Error("Missing chase target");
  const cycle = s.cycle;
  if (s.runs >= s.target)
    return {
      cycle,
      winner: s.battingTeam,
      by: "wickets",
      margin: 10 - s.wickets,
    };
  const margin = s.target - 1 - s.runs;
  return {
    cycle,
    winner: margin ? s.bowlingTeam : null,
    by: margin ? "runs" : "tie",
    margin,
  };
}

export function score(before: State, outcome: Outcome) {
  const s = structuredClone(before);
  const over = Math.floor(s.legalBalls / 6) + 1;
  const delivery = ++s.attempts;
  const wicketKind = outcome.kind === "wicket" ? outcome.dismissal : null;
  if (wicketKind && s.freeHit) throw new Error("Protected free hit");
  const isLegal = outcome.kind === "legal" || outcome.kind === "wicket";
  const noBalls = Number(outcome.kind === "noBall");
  const wide = Number(outcome.kind === "wide");
  // The penalty can end a chase immediately. Running stops at the target,
  // but a winning boundary counts in full.
  const needed =
    s.target === null
      ? Infinity
      : Math.max(0, s.target - s.runs - wide - noBalls);
  const attempted =
    outcome.kind === "wide"
      ? outcome.completed
      : outcome.kind === "wicket"
        ? 0
        : outcome.runs;
  const completed = attempted >= 4 ? 0 : Math.min(needed, attempted);
  const batRuns = wide || !needed ? 0 : attempted >= 4 ? attempted : completed;
  const wides = wide * (1 + completed);
  const total = batRuns + wides + noBalls;
  const batter = s.batting.find((b) => b.player === s.striker)!;
  const bowler = s.bowling.find((b) => b.player === s.bowler)!;
  batter.balls += 1 - wide;
  batter.runs += batRuns;
  batter.fours += Number(batRuns === 4);
  batter.sixes += Number(batRuns === 6);
  bowler.runs += total;
  bowler.legalBalls += Number(isLegal);
  s.legalBalls += Number(isLegal);
  s.freeHit = !!noBalls || (!isLegal && s.freeHit);
  s.wides += wides;
  s.noBalls += noBalls;
  s.batRuns += batRuns;
  s.runs += total;
  s.overRuns += total;
  if (wicketKind) {
    batter.out = true;
    bowler.wickets++;
    s.wickets++;
    s.wicketScore = s.runs;
    if (s.wickets < 10) s.striker = s.batting[s.wickets + 1]!.player;
  }
  if (completed % 2) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  const overComplete = isLegal && s.legalBalls % 6 === 0;
  const inningsComplete =
    s.wickets === 10 ||
    s.legalBalls === 120 ||
    (s.target !== null && s.runs >= s.target);
  const result = inningsComplete && s.innings === 2 ? resultFor(s) : null;
  const snapshot = {
    scoreboard: scoreboard(s),
    firstDelivery: delivery === 1,
    overComplete,
    overRuns: s.overRuns,
    inningsComplete,
    matchComplete: !!result,
    result,
    freeHit: before.freeHit,
    completedRuns: completed,
  };
  if (overComplete) {
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    s.attempts = 0;
    s.overRuns = 0;
    // Only the five active slots rotate. A sixth row preserves legacy figures.
    s.bowler = s.bowling[over % 5]!.player;
  }
  const next = result
    ? startInnings(s.cycle + 1, null, result)
    : inningsComplete
      ? startInnings(s.cycle, s.runs + 1, s.previousResult)
      : s;
  return {
    next,
    snapshot,
    ball: {
      cycle: before.cycle,
      innings: before.innings,
      over,
      delivery,
      striker: before.striker,
      nonStriker: before.nonStriker,
      bowler: before.bowler,
      batRuns,
      wides,
      noBalls,
      isLegal,
      wicketKind,
      dismissedBatter: wicketKind ? before.striker : null,
    },
  };
}
