import {
  currentAttack,
  lineup,
  score,
  scoreboard,
  startInnings,
  teams,
  type State,
} from "../../backend/src/cricket";
import { squads } from "../../backend/src/roster";
import type { Ball, Game } from "./live";

// One cycle, one atomic write. No session, server response objects or user text.
export const scoreKey = "krikbuzz.public-score.v1";
const identities = teams.map((t) => [t.name, squads[t.id].map((p) => p.name)]);
const maxBalls = 512;
const integer = (x: number) => Number.isSafeInteger(x) && x >= 0;
function figures(s: State) {
  const { batting, bowling } = lineup(s);
  // PostgreSQL JSONB can reorder object keys. Project explicit public fields.
  return {
    score: scoreboard(s),
    striker: s.striker,
    nonStriker: s.nonStriker,
    bowler: s.bowler,
    batting: batting.map((p) => [
      p.player,
      p.runs,
      p.balls,
      p.fours,
      p.sixes,
      p.out,
      p.strikeRate,
    ]),
    bowling: bowling.map((p) => [
      p.player,
      p.overs,
      p.runs,
      p.wickets,
      p.economy,
    ]),
  };
}
export function saveScore(game: Game, rows: Ball[], at: number) {
  const { state, seq } = game;
  if (
    rows.length > maxBalls ||
    !integer(seq) ||
    !integer(at) ||
    (rows.length && rows.at(-1)?.seq !== seq)
  )
    return false;
  const data = {
    matchId: "demo",
    cycle: state.cycle,
    seq,
    at,
    identities,
    innings: state.innings,
    figures: figures(state),
    // Store only reducer inputs and identity checks. Rebuild all over and partnership statistics on read.
    deliveries: rows.map((b) => [
      b.seq,
      b.batter,
      b.bowler,
      b.wicket?.kind ?? null,
      b.batRuns,
      b.extras.wides,
      b.extras.noBalls,
      b.commentary ?? null,
      b.source ?? null,
      b.detail?.milestones ?? [],
    ]),
  };
  try {
    const json = JSON.stringify(data);
    if (json.length > 400000) return false;
    localStorage.setItem(scoreKey, json);
    return true;
  } catch {
    return false;
  }
}

export function loadScore(): Game | undefined {
  try {
    const raw = localStorage.getItem(scoreKey);
    if (!raw || raw.length > 400000) return;
    const data = JSON.parse(raw);
    const { matchId, cycle, seq, at, deliveries } = data;
    if (
      matchId !== "demo" ||
      !integer(seq) ||
      !integer(at) ||
      at <= 0 ||
      at > Date.now() + 60000 ||
      !integer(cycle) ||
      !cycle ||
      JSON.stringify(data.identities) !== JSON.stringify(identities) ||
      !Array.isArray(deliveries) ||
      deliveries.length > maxBalls ||
      deliveries.length > seq
    )
      return;
    let state = startInnings(cycle);
    const feed: Ball[] = [];
    for (const entry of deliveries) {
      const [
        n,
        batter,
        bowler,
        kind,
        runs,
        wides,
        noBalls,
        line,
        source,
        milestones = [],
      ] = entry;
      if (
        n !== seq - deliveries.length + feed.length + 1 ||
        batter !== state.striker ||
        ![0, 1, 2, 3, 4, 6].includes(runs) ||
        ![0, 1, 2, 3, 4].includes(wides) ||
        ![0, 1].includes(noBalls) ||
        (wides && (runs || noBalls)) ||
        (kind !== null &&
          (!["LBW", "BOWLED"].includes(kind) || runs || wides || noBalls)) ||
        (line !== null && (typeof line !== "string" || line.length > 500)) ||
        !Array.isArray(milestones) ||
        milestones.length > 3 ||
        milestones.some((m) => typeof m !== "string" || m.length > 120) ||
        ![null, "ai", "fallback"].includes(source)
      )
        return;
      if (!feed.length && bowler === "AUS-7")
        state.bowler = state.bowling[0]!.player = bowler;
      if (state.bowler !== bowler) state = currentAttack(state);
      if (state.bowler !== bowler) return;
      const { ball, snapshot, next } = score(
        state,
        kind
          ? { kind: "wicket", dismissal: kind }
          : wides
            ? { kind: "wide", completed: (wides - 1) as 0 | 1 | 2 | 3 }
            : { kind: noBalls ? "noBall" : "legal", runs },
      );
      if (snapshot.matchComplete || ball.batRuns !== runs) return;
      feed.push({
        ...ball,
        ...snapshot,
        type: "ball",
        seq: n,
        matchId,
        batter,
        extras: { wides, noBalls },
        totalRuns: runs + wides + noBalls,
        wicket: kind ? { kind } : null,
        batRuns: runs,
        completedRuns: snapshot.completedRuns as Ball["completedRuns"],
        ...(milestones.length ? { detail: { milestones } } : {}),
        commentary: line ?? undefined,
        source: source ?? undefined,
      });
      state = next;
    }
    state = currentAttack(state);
    if (
      state.innings !== data.innings ||
      JSON.stringify(figures(state)) !== JSON.stringify(data.figures)
    )
      return;
    return { seq, state, feed: feed.reverse(), savedAt: at, restored: true };
  } catch {
    return;
  }
}
