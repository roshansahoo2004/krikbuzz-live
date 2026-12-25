import type { State, score } from "./cricket.js";
import { teams } from "./cricket.js";
import { player } from "./roster.js";

type Delivery = ReturnType<typeof score>;
type Ball = Delivery["ball"];
const team = (id: string) => teams.find((t) => t.id === id)?.name ?? id;
const runs = (n: number) => (n === 1 ? "one run" : n + " runs");

// A separate deterministic stream keeps the scorer's random draws unchanged.
export function describe(
  seq: number,
  before: State,
  ball: Ball,
  snapshot: Delivery["snapshot"],
) {
  let seed = Math.imul(seq, 2654435761) >>> 0;
  function pick(...choices: string[]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return choices[Math.floor((seed / 4294967296) * choices.length)]!;
  }
  const spin = ["IND-7", "IND-8", "IND-9", "AUS-10"].includes(ball.bowler);
  const variation = spin
    ? pick("flighted ball", "quicker one", "drifting delivery")
    : pick("seam delivery", "slower ball", "cross-seam delivery");
  const { wicketKind, wides, batRuns: r } = ball;
  const penaltyWin = !!ball.noBalls && !r && snapshot.matchComplete;
  const length = wicketKind
    ? "full"
    : pick("full", "on a good length", "short");
  const line = wides
    ? pick("down the leg side", "well outside off")
    : wicketKind
      ? "on the stumps"
      : length === "short"
        ? "outside off"
        : pick("outside off", "on off stump");
  const direction =
    penaltyWin || wides || wicketKind
      ? null
      : r === 6
        ? length === "short"
          ? "deep midwicket"
          : pick("long-off", "long-on", "extra cover")
        : length === "short"
          ? pick("point", "backward point")
          : pick("cover", "mid-off", "extra cover");
  const shot =
    penaltyWin || wides
      ? null
      : wicketKind
        ? "defence"
        : r === 6
          ? length === "short"
            ? "pull"
            : "lofted drive"
          : length === "short"
            ? "cut"
            : !r
              ? "defensive push"
              : "drive";
  const batter = before.batting.find((p) => p.player === ball.striker)!;
  const bowler = before.bowling.find((p) => p.player === ball.bowler)!;
  const batterRuns = batter.runs + r,
    faced = batter.balls + Number(!wides);
  const bowlerWickets = bowler.wickets + Number(!!wicketKind);
  const start = before.wicketScore ?? (before.wickets === 0 ? 0 : null);
  const stand = start === null ? null : snapshot.scoreboard.runs - start;
  const milestones: string[] = [];
  for (const mark of [50, 100, 150, 200]) {
    if (batter.runs < mark && batterRuns >= mark)
      milestones.push(
        `${ball.striker} reaches ${mark} in ${faced} ${faced === 1 ? "ball" : "balls"}.`,
      );
    if (
      start !== null &&
      stand !== null &&
      before.runs - start < mark &&
      stand >= mark
    )
      milestones.push(`The partnership reaches ${mark}.`);
  }
  if (wicketKind && [3, 5].includes(bowlerWickets))
    milestones.push(
      `${ball.bowler} has ${bowlerWickets} wickets in the innings.`,
    );
  return {
    length,
    line,
    variation,
    shot,
    direction,
    contact:
      penaltyWin || wides
        ? null
        : wicketKind
          ? "missed"
          : !r
            ? "controlled"
            : "clean",
    fielding: penaltyWin
      ? null
      : wides
        ? wides > 1
          ? "runs taken"
          : "no run attempted"
        : wicketKind
          ? null
          : r === 6
            ? "clears rope"
            : r === 4
              ? "reaches rope"
              : !r
                ? "stopped"
                : "kept inside",
    boundary: r === 6 ? "six" : r === 4 ? "four" : null,
    dismissal: wicketKind,
    batterRuns,
    faced,
    bowlerWickets,
    stand,
    milestones,
    phase:
      ball.over <= 6
        ? "powerplay"
        : ball.over <= 15
          ? "middle overs"
          : "death overs",
  };
}

export type Detail = ReturnType<typeof describe>;
export type Report = Delivery["snapshot"] & {
  seq: number;
  batter: string;
  bowler: string;
  batRuns: number;
  over: number;
  totalRuns: number;
  wicket: { kind: string } | null;
  extras: { wides: number; noBalls: number };
  isLegal: boolean;
  detail?: Detail;
};

function action(b: Report): [string, string] {
  const { batter: x, bowler: y, batRuns: r, wicket, extras, detail: d } = b;
  if (extras.wides) {
    const result =
      extras.wides > 1
        ? `They run ${b.completedRuns}, making ${extras.wides} wides in all.`
        : b.inningsComplete
          ? "The extra seals the chase."
          : "One extra, and the ball must be bowled again.";
    return [
      `Wide! ${y} sends it${d ? " " + d.line : " wide"}. ${result}`,
      `${x} watches it go${d ? " " + d.line : ""}. Wide from ${y}. ${result}`,
    ];
  }
  const nb = extras.noBalls ? "No-ball! " : b.freeHit ? "Free hit! " : "";
  const prefix = nb + (r === 6 ? "SIX! " : r === 4 ? "FOUR! " : "");
  const outcome = wicket
    ? `${x} is out ${wicket.kind} to ${y}.`
    : `${x} takes ${runs(r)} off ${y}.`;
  if (!d) {
    const play = wicket
      ? `WICKET! ${y} dismisses ${x} (${wicket.kind}).`
      : r === 0
        ? `${x} cannot add to the score off the bat against ${y}.`
        : `${y} to ${x}, ${runs(r)} off the bat.`;
    return [prefix + outcome, prefix + play];
  }
  if (extras.noBalls && b.inningsComplete && !r)
    return [
      `No-ball from ${y}! The penalty brings up the winning run.`,
      `The chase ends on a no-ball from ${y}. No runs needed off the bat.`,
    ];
  const pitch = `${d.length} ${d.line}`;
  if (wicket) {
    const finish =
      wicket.kind === "BOWLED"
        ? "goes through the defence and hits the stumps"
        : "beats the bat and strikes the pad in front. Out lbw";
    return [
      `WICKET! ${y} pitches it up on the stumps. The ${d.variation} ${finish}. ${x} departs for ${d.batterRuns}.`,
      `WICKET! ${x} falls for ${d.batterRuns} off ${d.faced} ${d.faced === 1 ? "ball" : "balls"}. A ${d.variation} from ${y} ${finish}.`,
    ];
  }
  const where = d.direction;
  const taken = ["", "a single", "two", "three"][r];
  const shot =
    r === 6
      ? `sends the ${d.shot} over ${where} and clear of the rope`
      : r === 4
        ? `times the ${d.shot} through ${where} and finds the boundary`
        : !r
          ? `plays a ${d.shot} towards ${where}, straight to the fielder. No run off the bat`
          : `places the ${d.shot} past ${where} for ${taken}`;
  const alternative =
    r === 6
      ? `${x} goes aerial. The ${d.shot} sails over ${where} for six`
      : r === 4
        ? `The gap at ${where} is enough for ${x}. A crisp ${d.shot} runs away to the rope`
        : !r
          ? `No way through at ${where}. ${x} plays a ${d.shot} but the ball is stopped cleanly`
          : r === 1
            ? `${x} picks out a gap at ${where} with a ${d.shot} and changes ends`
            : `${x} finds space beyond ${where} with a ${d.shot}. They come back for ${taken}`;
  const lead =
    d.length === "short"
      ? `${y} drops it short ${d.line}`
      : d.length === "full"
        ? `${y} pitches it up ${d.line}`
        : `${y} hits a good length ${d.line}`;
  return [
    `${prefix}${lead}. ${x} ${shot}.`,
    `${prefix}A ${d.variation} from ${y}, ${pitch}. ${alternative}.`,
  ];
}

export function clauses(b: Report) {
  const { scoreboard: s, detail: d, result } = b;
  const score = `${team(s.battingTeam)} ${s.runs}/${s.wickets}`;
  const final = result
    ? result.winner
      ? `${team(result.winner)} win by ${result.margin} ${result.margin === 1 ? result.by.slice(0, -1) : result.by}.`
      : "The match ends in a tie."
    : b.inningsComplete
      ? `Innings complete. ${team(s.bowlingTeam)} need ${s.runs + 1} to win.`
      : "";
  const context = [
    `${score} after ${s.overs} overs.`,
    `${b.overRuns === 0 ? "No runs" : b.overRuns === 1 ? "One run" : runs(b.overRuns)} from the over${b.overComplete || b.inningsComplete ? "" : " so far"}.`,
  ];
  if (d) {
    if (!b.wicket && !b.extras.wides)
      context.push(
        `${b.batter} is on ${d.batterRuns} off ${d.faced} ${d.faced === 1 ? "ball" : "balls"}.`,
      );
    if (d.stand !== null && d.stand > 0)
      context.push(
        b.wicket
          ? `That ends a stand of ${runs(d.stand)}.`
          : `The pair have added ${runs(d.stand)}.`,
      );
    if (b.over <= 6) context.push(`${score} in the powerplay.`);
    if (b.wicket && !d.milestones.length)
      context.push(`${b.bowler} now has ${d.bowlerWickets} for the innings.`);
  }
  if (d && b.over === 6 && b.overComplete)
    context.push(`End of the powerplay with ${score}.`);
  const rotate = (offset: number) =>
    context[(b.seq + offset) % context.length]!;
  const close = [rotate(0), rotate(1)];
  if (!b.isLegal) close.push(`The legal ball count stays at ${s.legalBalls}.`);
  else if (s.runsRequired !== null && !b.inningsComplete)
    close.push(
      `${s.runsRequired === 1 ? "One run" : runs(s.runsRequired)} needed from ${s.ballsRemaining} ${s.ballsRemaining === 1 ? "ball" : "balls"}.`,
    );
  const must = [
    ...(d?.milestones ?? []),
    !b.inningsComplete && b.extras.noBalls ? "Free hit to follow." : "",
    final,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    play: action(b),
    close: close.map((c) => [c, must].filter(Boolean).join(" ")),
  };
}

export function localLine(b: Report) {
  const { play, close } = clauses(b);
  const chase =
    close.length === 3 && b.isLegal && (b.over >= 16 || b.seq % 3 === 0);
  const choice = ((b.seq >>> 2) ^ b.seq) & 1;
  return play[choice] + " " + close[chase ? 2 : 0];
}

export function brief(b: Report) {
  const d = b.detail;
  return {
    batter: player(b.batter),
    bowler: player(b.bowler),
    over: b.over,
    score: [b.scoreboard.runs, b.scoreboard.wickets],
    total: b.totalRuns,
    needed: b.scoreboard.runsRequired,
    remaining: b.scoreboard.ballsRemaining,
    ...(d
      ? {
          phase: d.phase,
          delivery: [d.length, d.line, d.variation, d.shot, d.direction],
          bat: [d.batterRuns, d.faced],
          wickets: d.bowlerWickets,
        }
      : {}),
    ...clauses(b),
  };
}
