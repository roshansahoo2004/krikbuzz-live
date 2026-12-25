import { loadScore } from "./offline";
import {
  currentAttack,
  score,
  type State,
  type Outcome,
  type scoreboard,
} from "../../backend/src/cricket";
export type Ball = {
  commentary?: string;
  detail?: { milestones: string[] };
  source?: "ai" | "fallback";
  type: "ball";
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  delivery: number;
  nonStriker?: string;
  isLegal?: boolean;
  overComplete?: boolean;
  overRuns?: number;
  batter: string;
  bowler: string;
  batRuns: 0 | 1 | 2 | 3 | 4 | 6;
  totalRuns: number;
  completedRuns: 0 | 1 | 2 | 3;
  extras: { wides: number; noBalls: number };
  wicket: null | { kind: "LBW" | "BOWLED" };
  scoreboard: ReturnType<typeof scoreboard>;
  inningsComplete: boolean;
  matchComplete: boolean;
};
type Snapshot = Pick<
  State,
  | "cycle"
  | "innings"
  | "striker"
  | "nonStriker"
  | "bowler"
  | "batting"
  | "bowling"
  | "previousResult"
  | "attempts"
  | "overRuns"
> & {
  id: string;
  scoreboard: ReturnType<typeof scoreboard>;
  lastSeq: number;
};
export type Game = {
  savedAt?: number;
  restored?: boolean;
  state: State;
  seq: number;
  feed: Ball[];
  archivedLines?: Map<number, string>;
};
export type Status =
  "Connecting" | "Live" | "Reconnecting" | "Offline" | "Error";
export type View = {
  messages?: Chat[];
  summaryVersion?: number;
  connected?: number;
  status: Status;
  game?: Game;
  windowVersion?: number;
  boardVersion?: number;
};
export type Chat = {
  id: string;
  cycle: number;
  name: string;
  text: string;
  createdAt: string;
};
export function mergeChat(a: Chat[], b: Chat[], cycle: number) {
  const map = new Map<string, Chat>();
  for (const m of [...a, ...b]) if (m.cycle === cycle) map.set(m.id, m);
  return [...map.values()]
    .sort((x, y) => Number(BigInt(x.id) - BigInt(y.id)))
    .slice(-200);
}
export function restore(match: Snapshot, feed: Ball[]): Game {
  const {
    lastSeq,
    scoreboard: { extras, ...board },
    ...lineup
  } = match;
  if (
    !Number.isSafeInteger(lastSeq) ||
    lastSeq < 0 ||
    match.id !== "demo" ||
    !Array.isArray(match.batting) ||
    !Array.isArray(match.bowling)
  )
    throw Error("Invalid snapshot");
  return {
    seq: lastSeq,
    state: {
      ...lineup,
      ...board,
      wides: extras.wides,
      noBalls: extras.noBalls,
    },
    feed: feed
      .filter((b) => b.seq <= lastSeq)
      .slice(-16)
      .reverse(),
  };
}

function outcome(ball: Ball): Outcome {
  if (ball.wicket) return { kind: "wicket", dismissal: ball.wicket.kind };
  if (ball.extras.wides) return { kind: "wide", completed: ball.completedRuns };
  return { kind: ball.extras.noBalls ? "noBall" : "legal", runs: ball.batRuns };
}
export function apply(game: Game, ball: Ball): Game {
  if (
    ball.type !== "ball" ||
    ball.matchId !== "demo" ||
    !Number.isSafeInteger(ball.seq)
  )
    throw Error("Invalid event");
  if (ball.seq <= game.seq) return game;
  if (ball.seq !== game.seq + 1) throw Error("Sequence gap");
  // Reconnect can cross the bowling change. Replay the previous rotation
  // until the server sends a delivery from its replacement.
  const state =
    ball.bowler === game.state.bowler ? game.state : currentAttack(game.state);
  const { next, snapshot } = score(state, outcome(ball));
  if (
    ball.innings !== game.state.innings ||
    ball.cycle !== game.state.cycle ||
    ball.batter !== game.state.striker ||
    ball.bowler !== state.bowler ||
    snapshot.scoreboard.runs !== ball.scoreboard.runs ||
    snapshot.scoreboard.legalBalls !== ball.scoreboard.legalBalls ||
    snapshot.scoreboard.wickets !== ball.scoreboard.wickets
  )
    throw Error("Inconsistent score");
  return {
    state: next,
    seq: ball.seq,
    archivedLines:
      next.cycle === game.state.cycle ? game.archivedLines : undefined,
    feed: [ball, ...game.feed.slice(0, 511)],
  };
}

const base = import.meta.env.VITE_API_URL || "";
export function follow(render: (view: View) => void) {
  let messages: Chat[] = [],
    summaryVersion = 0,
    connected = 0;
  const lines = new Map<number, string>();
  let reconcile: number | undefined;
  function commentary(seq: number, text: string) {
    if (!game || !Number.isSafeInteger(seq) || typeof text !== "string") return;
    if (seq > game.seq) {
      lines.set(seq, text);
      if (lines.size > 32) lines.delete(lines.keys().next().value!);
      return;
    }
    if (!game.feed.some((b) => b.seq === seq)) {
      const archivedLines = new Map(game.archivedLines);
      archivedLines.set(seq, text);
      if (archivedLines.size > 512)
        archivedLines.delete(archivedLines.keys().next().value!);
      game = { ...game, archivedLines };
      return;
    }
    game = {
      ...game,
      feed: game.feed.map((b) =>
        b.seq === seq ? { ...b, commentary: text, source: "ai" } : b,
      ),
    };
  }
  let windowVersion = 0,
    boardVersion = 0;
  let game: Game | undefined;
  let recovering = false;
  let watermark = 0;
  function fallback() {
    if (!game) game = loadScore();
    recovering = !!game;
  }
  let socket: WebSocket | undefined;
  let request: AbortController | undefined;
  let timer: number | undefined;
  let timeout: number | undefined;
  let retries = 0,
    version = 0;
  function status(status: Status) {
    if (game?.restored && recovering && status !== "Live") status = "Offline";
    if (status === "Live" && game) {
      if (recovering && game.seq < watermark) status = "Reconnecting";
      else {
        if (recovering) windowVersion++;
        if (!game.savedAt || recovering)
          game = { ...game, savedAt: Date.now(), restored: false };
        recovering = false;
      }
    }
    render({
      status,
      game,
      windowVersion,
      boardVersion,
      messages,
      summaryVersion,
      connected,
    });
  }
  function cancel() {
    version++;
    window.clearTimeout(reconcile);
    lines.clear();
    window.clearTimeout(timer);
    window.clearTimeout(timeout);
    request?.abort();
    socket?.close();
    socket = undefined;
  }
  function retry() {
    cancel();
    if (!game && !retries) fallback();
    if (!navigator.onLine) {
      fallback();
      status("Offline");
      return;
    }
    const delay =
      Math.min(10000, 400 * 2 ** Math.min(retries, 5)) *
      (0.75 + Math.random() * 0.25);
    retries++;
    status(retries >= 5 ? "Error" : "Reconnecting");
    timer = window.setTimeout(connect, delay);
  }
  async function connect() {
    cancel();
    const current = version;
    if (!navigator.onLine) {
      fallback();
      status("Offline");
      return;
    }
    status(retries || recovering ? "Reconnecting" : "Connecting");
    try {
      if (!game || (game.restored && retries >= 3)) {
        const controller = new AbortController();
        request = controller;
        const signal = AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(6000),
        ]);
        const res = await fetch(base + "/api/matches", { signal });
        if (!res.ok) throw Error();
        const snapshot: Snapshot = (await res.json()).matches[0];
        // A stale or incompatible cursor can be refused at upgrade. Bootstrap
        // again only when the server cannot resume from that cursor.
        if (game && snapshot.lastSeq >= game.seq) {
          watermark = snapshot.lastSeq;
        } else {
          const recent = await fetch(
            base +
              "/api/matches/demo/balls?since=" +
              Math.max(0, snapshot.lastSeq - 16),
            { signal },
          );
          if (!recent.ok) throw Error();
          const feed = await recent.json();
          if (version !== current) return;
          game = restore(snapshot, feed.balls);
          recovering = false;
          status("Connecting");
        }
      }
      if (current !== version) return;
      const url = new URL(
        import.meta.env.VITE_WS_URL || base + "/ws",
        location.href,
      );
      url.protocol =
        location.protocol === "https:" ||
        ["https:", "wss:"].includes(url.protocol)
          ? "wss:"
          : "ws:";
      url.searchParams.set("matchId", "demo");
      url.searchParams.set("updates", "1");
      url.searchParams.set("since", String(game.seq));
      const ws = new WebSocket(url);
      socket = ws;
      function watchdog() {
        window.clearTimeout(timeout);
        timeout = window.setTimeout(retry, 12000);
      }
      watchdog();
      // Recovery for commentary published during HTTP bootstrap or a Redis gap.
      async function refreshLines() {
        if (version !== current || !game) return;
        try {
          const response = await fetch(base + "/api/matches/demo/commentary", {
            signal: AbortSignal.timeout(5000),
          });
          if (!response.ok) throw Error();
          const data = await response.json();
          if (version !== current) return;
          for (const ball of data.balls)
            if (ball.source === "ai") commentary(ball.seq, ball.commentary);
          status("Live");
        } catch {
          /* A failed refresh must not interrupt score delivery. */
        }
        if (version === current)
          reconcile = window.setTimeout(refreshLines, 20000);
      }
      ws.onopen = () => {
        if (version === current) {
          if (recovering && game) {
            // An open socket does not yet mean replay has caught up.
            watermark = Infinity;
            const cursor = game.seq;
            void fetch(base + "/api/matches", {
              cache: "no-store",
              signal: AbortSignal.timeout(6000),
            })
              .then(async (res) => {
                if (!res.ok) throw Error();
                const snapshot: Snapshot = (await res.json()).matches[0];
                if (current !== version || !game) return;
                if (
                  snapshot.id !== "demo" ||
                  !Number.isSafeInteger(snapshot.lastSeq) ||
                  snapshot.lastSeq < cursor
                ) {
                  game = undefined;
                  recovering = false;
                  throw Error();
                }
                watermark = snapshot.lastSeq;
                if (game.seq === watermark)
                  game = { ...game, state: restore(snapshot, []).state };
                status("Live");
              })
              .catch(() => {
                if (current === version) retry();
              });
          }
          connected++;
          void refreshLines();
          windowVersion++;
          boardVersion++;
          status("Live");
          watchdog();
        }
      };
      ws.onmessage = (event) => {
        if (version !== current || !game) return;
        try {
          const message = JSON.parse(event.data);
          if (message.type !== "ball") {
            if (message.matchId !== "demo") return;
            if (message.type === "prediction_window") windowVersion++;
            else if (message.type === "leaderboard_updated") boardVersion++;
            else if (
              message.type === "chat" &&
              message.message.cycle >= game.state.cycle
            )
              messages = mergeChat(
                messages,
                [message.message],
                message.message.cycle,
              );
            else if (message.type === "commentary" && message.source === "ai")
              commentary(message.seq, message.commentary);
            else if (message.type === "summary") summaryVersion++;
            else return;
            status("Live");
            return;
          }
          const next = apply(game, message);
          if (next === game) return;
          game = next;
          const early = lines.get(game.seq);
          if (early) {
            lines.delete(game.seq);
            commentary(game.seq, early);
          }
          retries = 0;
          watchdog();
          status("Live");
        } catch {
          // A persistent mismatch needs a fresh snapshot rather than an endless loop.
          if (retries >= 2) game = undefined;
          retry();
        }
      };
      ws.onclose = ws.onerror = () => {
        if (version === current) retry();
      };
    } catch {
      if (version === current) retry();
    }
  }
  function offline() {
    cancel();
    fallback();
    status("Offline");
  }
  window.addEventListener("offline", offline);
  window.addEventListener("online", connect);
  void connect();
  return () => {
    cancel();
    window.removeEventListener("offline", offline);
    window.removeEventListener("online", connect);
  };
}
