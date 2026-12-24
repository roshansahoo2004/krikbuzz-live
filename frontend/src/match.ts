import type { Ball } from "./live";
import {
  bowlingFigures,
  startInnings,
  lineup,
  teams,
} from "../../backend/src/cricket";

import { player } from "../../backend/src/roster";
export { player };
export const team = (id: string) => teams.find((t) => t.id === id)?.name ?? id;
// Only use on generated match text. Keep fan text and user queries untouched.
export const matchText = (text: string) =>
  text.replace(
    /(?<![\p{L}\p{N}_-])(?:IND|AUS)-(?:1[01]|[1-9])(?![\p{L}\p{N}_-])/gu,
    player,
  );
export const legal = (b: Ball) =>
  b.isLegal ?? !(b.extras.wides || b.extras.noBalls);
export function badge(b: Ball) {
  if (b.wicket) return ["W", "wicket", "Wicket · " + b.wicket.kind] as const;
  if (b.extras.wides)
    return [
      (b.totalRuns > 1 ? b.totalRuns : "") + "Wd",
      "wide",
      b.totalRuns +
        (b.totalRuns === 1 ? " wide" : " wides") +
        " · illegal delivery",
    ] as const;
  if (b.extras.noBalls)
    return [
      (b.batRuns || "") + "Nb",
      "no-ball",
      "No-ball · " + b.totalRuns + " total · illegal delivery",
    ] as const;
  if (!b.batRuns) return ["•", "dot", "Dot ball"] as const;
  return [
    String(b.batRuns),
    b.batRuns === 4 ? "four" : b.batRuns === 6 ? "six" : "run",
    b.batRuns + " run" + (b.batRuns === 1 ? "" : "s"),
  ] as const;
}
export function combine(
  history: Ball[],
  feed: Ball[],
  cycle: number,
  seq: number,
) {
  const rows = new Map<number, Ball>();
  for (const b of [...history, ...feed]) {
    if (b.cycle !== cycle || b.seq > seq) continue;
    if (b.source === "ai" || rows.get(b.seq)?.source !== "ai")
      rows.set(b.seq, b);
  }
  return [...rows.values()].sort((a, b) => a.seq - b.seq);
}
export type Period = ReturnType<typeof analyse>;
export function analyse(rows: Ball[], innings: number) {
  const balls = rows.filter((b) => b.innings === innings);
  const state = startInnings(1, innings === 1 ? null : 1);
  // Build figures by recorded ID, even for retired bowling rotations.
  state.bowling = [];
  const maidens = new Map<string, number>();
  const overs: {
    number: number;
    runs: number;
    total: number;
    rate: number;
    wickets: number;
    legal: number;
    complete: boolean;
  }[] = [];
  const stands: {
    names: string[];
    runs: number;
    balls: number;
    closed: boolean;
  }[] = [];
  const falls: Ball[] = [];
  let fours = 0,
    sixes = 0;
  let soleBowler: string | null = null;
  for (const b of balls) {
    const { scoreboard: s } = b;
    const bat = state.batting.find((row) => row.player === b.batter)!;
    let bowl = state.bowling.find((row) => row.player === b.bowler);
    if (!bowl) {
      bowl = bowlingFigures(b.bowler);
      state.bowling.push(bowl);
    }
    bat.runs += b.batRuns;
    bat.balls += Number(!b.extras.wides);
    bat.fours += Number(b.batRuns === 4);
    bat.sixes += Number(b.batRuns === 6);
    fours += Number(b.batRuns === 4);
    sixes += Number(b.batRuns === 6);
    bowl.runs += b.totalRuns;
    bowl.legalBalls += Number(legal(b));
    if (b.wicket) {
      falls.push(b);
      bat.out = true;
      bowl.wickets++;
    }
    if (overs.at(-1)?.number !== b.over) {
      soleBowler = b.bowler;
      overs.push({
        number: b.over,
        runs: 0,
        total: 0,
        rate: 0,
        wickets: 0,
        legal: 0,
        complete: false,
      });
    } else if (soleBowler !== b.bowler) soleBowler = null;
    const o = overs.at(-1)!;
    o.runs += b.totalRuns;
    o.total = s.runs;
    o.rate = s.runRate;
    o.wickets = s.wickets;
    o.legal += Number(legal(b));
    o.complete = o.legal === 6;
    if (o.complete && legal(b) && !o.runs && soleBowler)
      maidens.set(b.bowler, (maidens.get(b.bowler) ?? 0) + 1);
    if (!stands.length || stands.at(-1)?.closed)
      stands.push({
        names: [b.batter, b.nonStriker ?? ""],
        runs: 0,
        balls: 0,
        closed: false,
      });
    const stand = stands.at(-1)!;
    stand.runs += b.totalRuns;
    stand.balls += Number(legal(b));
    stand.closed = !!b.wicket || b.inningsComplete;
  }
  return {
    ...lineup(state),
    team: state.battingTeam,
    balls,
    overs,
    falls,
    stands,
    maidens,
    fours,
    sixes,
    board: balls.at(-1)?.scoreboard,
  };
}
