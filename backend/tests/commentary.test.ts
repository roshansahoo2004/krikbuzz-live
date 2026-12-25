import { expect, it } from "vitest";
import {
  score,
  startInnings,
  type State,
  type Outcome,
} from "../src/cricket.js";
import { describe, localLine, clauses } from "../src/commentary.js";
import { commentary } from "../src/jobs.js";
import type { CommittedBall } from "../src/simulator.js";

function attempt(
  outcome: Outcome,
  seq = 1,
  before: State = startInnings(),
): CommittedBall {
  const { ball, snapshot } = score(before, outcome);
  const detail = describe(seq, before, ball, snapshot);
  return {
    ...snapshot,
    ...ball,
    commentary: "",
    source: "fallback",
    timestamp: new Date(0).toISOString(),
    matchId: "demo",
    simulated: true,
    type: "ball",
    seq,
    batter: ball.striker,
    wicket: ball.wicketKind
      ? { kind: ball.wicketKind, batter: ball.striker }
      : null,
    detail,
    extras: {
      wides: ball.wides,
      noBalls: ball.noBalls,
      total: ball.wides + ball.noBalls,
    },
    totalRuns: ball.batRuns + ball.wides + ball.noBalls,
  } satisfies CommittedBall;
}
it.each([0, 1, 2, 3, 4, 6] as const)(
  "describes legal %i with reproducible grounded wording",
  (r) => {
    const b = attempt({ kind: "legal", runs: r });
    expect(localLine(b)).toBe(localLine(attempt({ kind: "legal", runs: r })));
    expect(localLine(b)).toMatch(
      [
        /No way|No run/,
        /single|changes ends/,
        /two/,
        /three/,
        /FOUR!/,
        /never/,
        /SIX!/,
      ][r]!,
    );
    expect(localLine(b).split(" ").length).toBeGreaterThan(16);
    expect(localLine(b)).not.toMatch(/wicket|no-ball/i);
    if (r === 6) expect(b.detail?.shot).toMatch(/pull|lofted drive/);
  },
);
it("varies line, length and phrasing without changing scoring", () => {
  const lines = Array.from({ length: 24 }, (_, i) =>
    localLine(attempt({ kind: "legal", runs: 1 }, i + 1)),
  );
  expect(new Set(lines).size).toBeGreaterThan(12);
});
it.each(["BOWLED", "LBW"] as const)(
  "avoids incompatible dismissals for %s",
  (dismissal) => {
    const b = attempt({ kind: "wicket", dismissal });
    for (const line of clauses(b).play) {
      expect(line).toContain("WICKET!");
      expect(line).not.toMatch(/caught|catch|1 balls/);
      expect(line).toContain(
        dismissal === "BOWLED" ? "hits the stumps" : "lbw",
      );
    }
  },
);
it("distinguishes wides and no-balls and their correct penalties", () => {
  const wide = attempt({ kind: "wide", completed: 1 });
  expect(localLine(wide)).toContain("2 wides");
  expect(wide.detail?.shot).toBeNull();
  expect(wide.scoreboard.legalBalls).toBe(0);
  const noBall = attempt({ kind: "noBall", runs: 1 });
  expect(localLine(noBall)).toMatch(/No-ball!.*Free hit to follow/);
  expect(noBall.totalRuns).toBe(2);
  expect(noBall.scoreboard.legalBalls).toBe(0);
});
it("does not offer another delivery following a successful chase", () => {
  const b = attempt({ kind: "wide", completed: 0 }, 1, startInnings(1, 1));
  expect(localLine(b)).toContain("Australia win by 10 wickets");
  expect(localLine(b)).not.toContain("again");
});
it("reports batting and partnership thresholds only when crossed", () => {
  let s: State = startInnings();
  for (let i = 0; i < 8; i++) s = score(s, { kind: "legal", runs: 6 }).next;
  const b = attempt({ kind: "legal", runs: 4 }, 3, s);
  expect(localLine(b)).toContain("partnership reaches 50");
  expect(b.detail?.stand).toBe(52);
  const before = startInnings();
  before.batting[0]!.runs = before.runs = 48;
  expect(localLine(attempt({ kind: "legal", runs: 4 }, 4, before))).toContain(
    "IND-1 reaches 50",
  );
});
it("tracks bowling milestones, resets the stand and reports the innings target", () => {
  let s: State = startInnings();
  const wicket = { kind: "wicket", dismissal: "BOWLED" } as const;
  s = score(s, { kind: "legal", runs: 4 }).next;
  s = score(score(s, wicket).next, wicket).next;
  const third = attempt(wicket, 3, s);
  expect(localLine(third)).toContain("has 3 wickets");
  expect(third.detail?.stand).toBe(0);
  for (let i = 2; i < 9; i++) s = score(s, wicket).next;
  expect(localLine(attempt(wicket, 11, s))).toContain(
    "Australia need 5 to win",
  );
});
it("does not assign spin to pace bowlers and reports chase requirements", () => {
  const first = attempt({ kind: "legal", runs: 2 });
  const second = attempt({ kind: "legal", runs: 2 }, 3, startInnings(1, 50));
  expect(first.detail?.variation).toMatch(/seam|slower/);
  expect(second.detail?.variation).toMatch(/quicker|flighted|drifting/);
  expect(localLine(second)).toContain("48 runs needed from 119 balls");
});
it("never reconstructs a shot for legacy snapshots", () => {
  const b = attempt({ kind: "legal", runs: 6 });
  delete b.detail;
  expect(localLine(b)).toContain("SIX!");
  expect(JSON.stringify(clauses(b))).not.toMatch(
    /loft|seam|cover|rope|cut|drive|pull/,
  );
});
it("rejects invented prose, numbers and identities without dropping valid siblings", async () => {
  const balls = [1, 2, 3].map((i) => attempt({ kind: "legal", runs: 1 }, i));
  const result = await commentary(
    {
      enabled: true,
      run: async () => ({ 1: "IND-8 made 999", 2: "BX", 3: "AZ" }),
    },
    balls,
  );
  expect(result[0]).toBeNull();
  expect(result[1]).toContain("IND-1");
  expect(result[2]).toBeNull();
});
