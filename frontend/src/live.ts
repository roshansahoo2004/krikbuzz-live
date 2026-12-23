import {
  score,
  type State,
  type Outcome,
  type scoreboard,
} from "../../backend/src/cricket";
export type Ball = {
  type: "ball";
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  delivery: number;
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
export type Game = { state: State; seq: number; feed: Ball[] };
export type Status =
  "Connecting" | "Live" | "Reconnecting" | "Offline" | "Error";
export type View = {
  status: Status;
  game?: Game;
  windowVersion?: number;
  boardVersion?: number;
};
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
  const { next, snapshot } = score(game.state, outcome(ball));
  if (
    ball.innings !== game.state.innings ||
    ball.cycle !== game.state.cycle ||
    ball.batter !== game.state.striker ||
    ball.bowler !== game.state.bowler ||
    snapshot.scoreboard.runs !== ball.scoreboard.runs ||
    snapshot.scoreboard.legalBalls !== ball.scoreboard.legalBalls ||
    snapshot.scoreboard.wickets !== ball.scoreboard.wickets
  )
    throw Error("Inconsistent score");
  return {
    state: next,
    seq: ball.seq,
    feed: [ball, ...game.feed.slice(0, 15)],
  };
}

const base = import.meta.env.VITE_API_URL || "";
export function follow(render: (view: View) => void) {
  let windowVersion = 0,
    boardVersion = 0;
  let game: Game | undefined;
  let socket: WebSocket | undefined;
  let request: AbortController | undefined;
  let timer: number | undefined;
  let timeout: number | undefined;
  let retries = 0,
    version = 0;
  function status(status: Status) {
    render({ status, game, windowVersion, boardVersion });
  }
  function cancel() {
    version++;
    window.clearTimeout(timer);
    window.clearTimeout(timeout);
    request?.abort();
    socket?.close();
    socket = undefined;
  }
  function retry() {
    cancel();
    if (!navigator.onLine) {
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
      status("Offline");
      return;
    }
    status(retries ? "Reconnecting" : "Connecting");
    try {
      if (!game) {
        const controller = new AbortController();
        request = controller;
        const signal = AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(6000),
        ]);
        const res = await fetch(base + "/api/matches", { signal });
        if (!res.ok) throw Error();
        const snapshot: Snapshot = (await res.json()).matches[0];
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
        status("Connecting");
      }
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
      ws.onopen = () => {
        if (version === current) {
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
            else return;
            status("Live");
            return;
          }
          const next = apply(game, message);
          if (next === game) return;
          game = next;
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
