import { it, expect } from "vitest";
import {
  draw,
  score,
  scoreboard,
  lineup,
  startInnings,
  type State,
  type Outcome,
} from "../src/cricket.js";

const dot = { kind: "legal", runs: 0 } as const;
const wicket = { kind: "wicket", dismissal: "BOWLED" } as const;
const wide = { kind: "wide", completed: 0 } as const;
const noBall = { kind: "noBall", runs: 0 } as const;
function play(
  count: number,
  outcome: Outcome = dot,
  state: State = startInnings(),
) {
  for (let i = 0; i < count; i++) state = score(state, outcome).next;
  return state;
}

it.each([0, 1, 2, 3, 4, 6] as const)(
  "scores %i and rotates only on odd runs",
  (runs) => {
    const s = startInnings();
    const { next } = score(s, { kind: "legal", runs });
    expect(next.runs).toBe(runs);
    expect(s.runs).toBe(0);
    expect(next.striker).toBe(runs % 2 ? s.nonStriker : s.striker);
    expect(next.batting[0]).toMatchObject({
      runs,
      balls: 1,
      fours: Number(runs === 4),
      sixes: Number(runs === 6),
    });
  },
);
it("tracks physical runs independently of penalties and keeps free hits through extras", () => {
  const first = score(startInnings(), wide);
  expect(first.snapshot).toMatchObject({
    firstDelivery: true,
    overComplete: false,
    overRuns: 1,
    scoreboard: { runRate: 0, legalBalls: 0 },
  });
  expect(first.next.striker).toBe("IND-1");
  const second = score(first.next, { kind: "wide", completed: 1 });
  expect(second.next.striker).toBe("IND-2");
  const third = score(second.next, { kind: "noBall", runs: 1 });
  expect(third.next.striker).toBe("IND-1");
  expect(third.next.batting[1]!.balls).toBe(1);
  const next = score(score(third.next, wide).next, noBall).next;
  expect(next.freeHit).toBe(true);
  expect(() => score(next, wicket)).toThrow();
  expect(draw(true, () => 0.1)).toEqual(dot);
  expect(scoreboard(next)).toMatchObject({
    runs: 7,
    batRuns: 1,
    extras: { wides: 4, noBalls: 2, total: 6 },
    legalBalls: 0,
  });
  const legal = score(next, dot);
  expect(legal.snapshot.freeHit).toBe(true);
  expect(legal.next.freeHit).toBe(false);
  expect(legal.ball.delivery).toBe(6);
});
it("closes on legal ball six, rotates twice on a single and counts all extras", () => {
  const before = play(5, dot, score(startInnings(), wide).next);
  const { snapshot, next } = score(before, { kind: "legal", runs: 1 });
  expect(snapshot).toMatchObject({
    overComplete: true,
    overRuns: 2,
    scoreboard: { overs: "1.0", runRate: 2 },
  });
  expect(next.striker).toBe("IND-1");
  expect(next.bowler).not.toBe(before.bowler);
  expect(score(next, dot).ball).toMatchObject({ over: 2, delivery: 1 });
  expect(score(before, dot).next.striker).toBe("IND-2");
});
it("maintains strike rate, economy, wickets and replacement batters", () => {
  const next = score(
    score(startInnings(), { kind: "legal", runs: 4 }).next,
    wicket,
  ).next;
  expect(lineup(next).batting[0]).toMatchObject({
    runs: 4,
    balls: 2,
    strikeRate: 200,
    out: true,
  });
  expect(lineup(next).bowling[0]).toMatchObject({
    runs: 4,
    wickets: 1,
    economy: 12,
    overs: "0.2",
  });
  expect(next.striker).toBe("IND-3");
});
it("uses eleven players and never bowls consecutive overs or exceeds four overs", () => {
  let s = startInnings();
  expect(s.batting).toHaveLength(11);
  for (let i = 0; i < 19; i++) {
    const next = play(6, dot, s);
    expect(next.bowler).not.toBe(s.bowler);
    s = next;
  }
  const last = play(5, dot, s);
  expect(last.bowling.map((b) => b.legalBalls)).toEqual([24, 24, 24, 24, 23]);
  const end = score(last, dot);
  expect(end.snapshot).toMatchObject({
    inningsComplete: true,
    overComplete: true,
    scoreboard: { overs: "20.0", legalBalls: 120 },
  });
  expect(end.next).toMatchObject({ innings: 2, target: 1, legalBalls: 0 });
});
it("ends at ten wickets, computes the chase and closes on a winning wide", () => {
  const first = score(
    play(9, wicket, score(startInnings(), { kind: "legal", runs: 6 }).next),
    wicket,
  );
  expect(first.snapshot.scoreboard.wickets).toBe(10);
  expect(scoreboard(first.next)).toMatchObject({
    target: 7,
    ballsRemaining: 120,
    runsRequired: 7,
    requiredRunRate: 0.35,
  });
  const chase = score(first.next, { kind: "legal", runs: 6 });
  expect(chase.snapshot.scoreboard.requiredRunRate).toBeCloseTo(6 / 119);
  const won = score(chase.next, wide);
  expect(won.snapshot.result).toEqual({
    cycle: 1,
    winner: "AUS",
    margin: 10,
    by: "wickets",
  });
  expect(won.next).toMatchObject({
    cycle: 2,
    innings: 1,
    runs: 0,
    target: null,
    previousResult: won.snapshot.result,
  });
});
it("counts winning boundaries in full but stops running or batting once a penalty wins", () => {
  expect(
    score(startInnings(1, 1), { kind: "legal", runs: 6 }).snapshot.scoreboard
      .runs,
  ).toBe(6);
  expect(
    score(startInnings(1, 2), { kind: "legal", runs: 3 }).ball.batRuns,
  ).toBe(2);
  expect(
    score(startInnings(1, 1), { kind: "noBall", runs: 6 }).ball.batRuns,
  ).toBe(0);
});
it("records ties and wins defending a score", () => {
  const tie = score(play(9, wicket, startInnings(1, 1)), wicket);
  expect(tie.snapshot.result).toMatchObject({
    winner: null,
    by: "tie",
    margin: 0,
  });
  const win = score(play(119, dot, startInnings(3, 10)), dot);
  expect(win.snapshot.result).toEqual({
    winner: "IND",
    by: "runs",
    margin: 9,
    cycle: 3,
  });
  expect(win.snapshot.scoreboard.requiredRunRate).toBeNull();
});
it("reproduces each generated outcome from an injected draw", () => {
  expect(draw(false, () => 0)).toEqual({ ...wide, completed: 1 });
  expect(draw(false, () => 0.05)).toEqual(noBall);
  expect(draw(false, () => 0.12)).toEqual({ kind: "wicket", dismissal: "LBW" });
});
