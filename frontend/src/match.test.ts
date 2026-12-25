import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { squads } from "../../backend/src/roster";
import { Timeline, overReport } from "./Score";
import { Scorecard, type TeamId } from "./Scorecard";
import { score, startInnings, type Outcome } from "../../backend/src/cricket";
import type { Ball } from "./live";
import { analyse, combine, player, matchText, badge } from "./match";
import { archive } from "./useArchive";
function simulate(events: Outcome[]) {
  let state = startInnings(4);
  return events.map((event, index) => {
    const { next, ball, snapshot } = score(state, event);
    state = next;
    return {
      ...ball,
      ...snapshot,
      seq: index + 700,
      type: "ball",
      matchId: "demo",
      batter: ball.striker,
      extras: { wides: ball.wides, noBalls: ball.noBalls },
      totalRuns: ball.batRuns + ball.wides + ball.noBalls,
      wicket: ball.wicketKind ? { kind: ball.wicketKind } : null,
    } as Ball;
  });
}
const wide: Outcome = { kind: "wide", completed: 1 };
const dot: Outcome = { kind: "legal", runs: 0 };
const wicket: Outcome = { kind: "wicket", dismissal: "LBW" };
const balls = simulate([
  wide,
  { kind: "noBall", runs: 1 },
  { kind: "legal", runs: 4 },
  wicket,
  ...Array(4).fill(dot),
  { kind: "legal", runs: 6 },
]);
it("renders a full over report including extras, figures and rates without extrapolating missing pages", () => {
  const end = balls[7]!;
  const summary = overReport(balls, end)!;
  expect(summary).toContain("India 8/1");
  expect(summary).toContain("1 wicket");
  expect(summary).toContain("Marcus Stoinis 1/8");
  expect(summary).toContain("CRR 8.00");
  expect(overReport(balls.slice(1), end)).toBeUndefined();
});
it("labels real sources separately and expands milestone and player tokens", () => {
  const rows = balls.map((b, i) => ({
    ...b,
    commentary: "IND-1 reaches 50.",
    detail: { milestones: ["50"] },
    source: i ? ("fallback" as const) : ("ai" as const),
  }));
  const html = renderToStaticMarkup(createElement(Timeline, { rows }));
  expect(html).toContain("AI commentary");
  expect(html).toContain("Simulated commentary");
  expect(html).toContain("Milestone");
  expect(html).toContain("Rohit Sharma reaches 50.");
  expect(html).not.toContain("IND-1");
});
describe("fixed 2024-inspired roster", () => {
  it("maps all players to distinct names", () => {
    const names = ["IND", "AUS"].flatMap((t) =>
      Array.from({ length: 11 }, (_, i) => player(t + "-" + (i + 1))),
    );
    expect(new Set(names).size).toBe(22);
    expect(names.every((n) => /^[a-z]+ [a-z]+$/i.test(n))).toBe(true);
    expect(names.join(", ")).toBe(
      "Rohit Sharma, Virat Kohli, Rishabh Pant, Suryakumar Yadav, Shivam Dube, Hardik Pandya, Ravindra Jadeja, Axar Patel, Kuldeep Yadav, Jasprit Bumrah, Arshdeep Singh, " +
        "David Warner, Travis Head, Mitchell Marsh, Glenn Maxwell, Marcus Stoinis, Tim David, Matthew Wade, Pat Cummins, Mitchell Starc, Adam Zampa, Josh Hazlewood",
    );
  });
  it("renders archived commentary and tied leaders without substring collisions", () => {
    expect(matchText("IND-1, IND-10, IND-11 and AUS-2.")).toBe(
      "Rohit Sharma, Jasprit Bumrah, Arshdeep Singh and Travis Head.",
    );
  });
  it("leaves unknown and embedded identifiers unchanged", () => {
    const raw = "AUS-12 IND-123 xIND-2 IND-1_A test-AUS-2 India 44/3";
    expect(matchText(raw)).toBe(raw);
    expect(player("unknown")).toBe("unknown");
  });
});
describe("team scorecards", () => {
  function card(selected: TeamId, events: Outcome[], commentary?: string) {
    const rows = simulate(events);
    if (commentary && rows.length)
      Object.assign(rows.at(-1)!, { commentary, source: "ai" });
    const state = events.reduce(
      (s, event) => score(s, event).next,
      startInnings(4),
    );
    return renderToStaticMarkup(
      createElement(Scorecard, {
        selected,
        state,
        periods: [analyse(rows, 1), analyse(rows, 2)],
        onSelect: vi.fn(),
      }),
    );
  }
  const first: Outcome[] = [
    { kind: "legal", runs: 4 },
    ...Array(10).fill(wicket),
  ];
  it("allows Australia before batting and lists all eleven players in order with roles and unavailable figures", () => {
    const html = card("AUS", [dot]);
    expect(html).not.toContain("disabled");
    expect(html).toMatch(/aria-pressed="true"><svg[^>]*aria-label="AUS"/);
    expect(html).toContain("Australia Playing XI");
    const xi = html.split("</table>")[0]!;
    const names = [...xi.matchAll(/<th scope="row">([^<]+)<small>/g)].map(
      (match) => match[1],
    );
    expect(names).toEqual(squads.AUS.map((p) => p.name));
    expect(xi).toContain("Matthew Wade<small>Wicketkeeper");
    expect(xi.match(/<td>Yet to bat/g)).toHaveLength(11);
    expect(xi.match(/>—<\/td>/g)).toHaveLength(55);
    expect(html).not.toContain("Fall of wickets");
  });
  it("takes the selected side's bowling figures from the opponent, including extras", () => {
    const html = card("AUS", [wide, wicket]);
    expect(html).toContain("Australia bowling");
    expect(html).toContain(
      "Marcus Stoinis *</th><td>0.1</td><td>0</td><td>2</td><td><b>1</b></td><td>12.00</td>",
    );
    expect(card("IND", [wide, wicket])).toContain(
      "Bowling figures will appear",
    );
  });
  it("replaces the XI at the innings transition even before the first chase delivery", () => {
    const start = card("AUS", first);
    expect(start).not.toContain("Playing XI");
    expect(start).toContain("Australia batting");
    expect(start).toContain("0/0 · 0.0 ov");
    const next = card("AUS", [...first, { kind: "legal", runs: 2 }]);
    expect(next).toContain("2/0 · 0.1 ov");
    expect(next).toContain("David Warner *<small>Not out");
    expect(next).toContain("Marcus Stoinis");
  });
  it("keeps India's completed batting separate from live Indian bowling and commentary patches", () => {
    const chase = [...first, dot];
    const india = card("IND", chase);
    expect(india).toContain("4/10 · 1.5 ov");
    expect(india).toContain("India bowling");
    expect(india).toContain("Ravindra Jadeja *");
    expect(card("IND", chase, "Dot ball.")).toBe(india);
    expect(card("AUS", chase)).toContain("Australia bowling");
  });
});
describe("delivery-derived statistics", () => {
  it("includes illegal attempts and incomplete overs with the original run rate", () => {
    const p = analyse(balls, 1);
    expect(p.overs).toMatchObject([
      { runs: 8, total: 8, legal: 6, wickets: 1, complete: true, rate: 8 },
      { runs: 6, total: 14, legal: 1, complete: false, rate: 12 },
    ]);
    expect(p.fours).toBe(1);
    expect(p.sixes).toBe(1);
    expect(p.batting.reduce((s, b) => s + b.balls, 0)).toBe(8);
    expect(p.bowling[0]).toMatchObject({ runs: 8, wickets: 1, legalBalls: 6 });
  });
  it("counts partnerships through the wicket and includes extras", () => {
    const p = analyse(balls, 1);
    expect(p.stands).toMatchObject([
      { runs: 8, balls: 2, closed: true },
      { runs: 6, balls: 5, closed: false },
    ]);
    expect(p.falls[0]?.scoreboard.runs).toBe(8);
  });
  it("counts only completed zero-run overs as maidens", () => {
    expect(
      analyse(simulate([wicket, ...Array(10).fill(dot)]), 1).maidens,
    ).toEqual(new Map([["AUS-5", 1]]));
    expect(
      analyse(simulate([wide, ...Array(6).fill(dot)]), 1).maidens.size,
    ).toBe(0);
  });
  it("keeps archived bowlers and does not credit a shared over as a maiden", () => {
    const old = simulate([wicket, ...Array(5).fill(dot)]).map((b) => ({
      ...b,
      bowler: "AUS-7",
    }));
    const archive = analyse(old, 1);
    expect(archive.maidens.get("AUS-7")).toBe(1);
    expect(archive.bowling).toMatchObject([
      { player: "AUS-7", wickets: 1, legalBalls: 6 },
    ]);
    expect(player(archive.falls[0]!.bowler)).toBe("Matthew Wade");
    old[5]!.bowler = "AUS-5";
    const split = analyse(old, 1);
    expect(split.maidens.size).toBe(0);
    expect(
      split.bowling.map((row) => [player(row.player), row.legalBalls]),
    ).toEqual([
      ["Matthew Wade", 5],
      ["Marcus Stoinis", 1],
    ]);
  });
  it("preserves final innings statistics when the reducer resets", () => {
    const rows = simulate([...Array(10).fill(wicket), wide]);
    expect(analyse(rows, 1).board).toMatchObject({
      wickets: 10,
      legalBalls: 10,
    });
    expect(analyse(rows, 2).board).toMatchObject({
      runs: 1,
      legalBalls: 0,
      runRate: 0,
    });
  });
  it("doesn't create a series for a future innings", () =>
    expect(analyse(balls, 2).overs).toEqual([]));
  it("deduplicates hot and historical rows without downgrading verified text", () => {
    const saved = {
      ...balls[0]!,
      source: "ai" as const,
      commentary: "Verified",
    };
    expect(combine([saved, balls[1]!], [...balls].reverse(), 4, 701)).toEqual([
      saved,
      balls[1],
    ]);
    expect(combine([saved], balls, 5, 701)).toEqual([]);
  });
  it("provides distinct accessible labels", () => {
    const kinds = balls.map((b) => badge(b)[1]);
    expect(kinds).toEqual([
      "wide",
      "no-ball",
      "four",
      "wicket",
      "dot",
      "dot",
      "dot",
      "dot",
      "six",
    ]);
    for (const r of [1, 2, 3] as const)
      expect(badge(simulate([{ kind: "legal", runs: r }])[0]!)[0]).toBe(
        String(r),
      );
  });
});
afterEach(() => vi.unstubAllGlobals());
it("loads all pages with cycle-scoped exclusive cursors", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ cycle: 4, balls: balls.slice(5), nextBefore: 705 }),
    )
    .mockResolvedValueOnce(
      Response.json({ cycle: 4, balls: balls.slice(0, 5), nextBefore: null }),
    );
  vi.stubGlobal("fetch", fetch);
  const entries = await archive(4, new AbortController().signal);
  expect(fetch.mock.calls[1]![0]).toContain("cycle=4&before=705");
  expect(entries).toEqual(balls);
});
it("rejects a response from another cycle", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ cycle: 5, balls: [], nextBefore: null }),
  );
  await expect(archive(4, new AbortController().signal)).rejects.toThrow(
    "Invalid page",
  );
});
