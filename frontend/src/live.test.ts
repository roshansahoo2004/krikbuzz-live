import { afterEach, expect, it, vi } from "vitest";
import {
  currentAttack,
  lineup,
  score,
  scoreboard,
  startInnings,
  type State,
  type Outcome,
} from "../../backend/src/cricket";
import { apply, follow, restore, type Ball, type View } from "./live";

function fixture(state = startInnings(), lastSeq = 40) {
  return {
    id: "demo",
    ...state,
    ...lineup(state),
    scoreboard: scoreboard(state),
    lastSeq,
  };
}
function ball(
  state: State,
  seq: number,
  event: Outcome = { kind: "legal", runs: 1 },
): Ball {
  const { ball, snapshot } = score(state, event);
  return {
    type: "ball",
    seq,
    matchId: "demo",
    ...ball,
    ...snapshot,
    batter: ball.striker,
    batRuns: ball.batRuns as Ball["batRuns"],
    completedRuns: snapshot.completedRuns as Ball["completedRuns"],
    extras: { wides: ball.wides, noBalls: ball.noBalls },
    totalRuns: ball.batRuns + ball.wides + ball.noBalls,
    wicket: ball.wicketKind ? { kind: ball.wicketKind } : null,
  };
}
it("applies a score once and rejects gaps without moving the cursor", () => {
  const game = restore(fixture(), []);
  const one = ball(game.state, 41);
  const next = apply(game, one);
  expect(next.state.runs).toBe(1);
  expect(next.state.striker).toBe("IND-2");
  expect(apply(next, one)).toBe(next);
  expect(() => apply(next, ball(next.state, 43))).toThrow("Sequence gap");
  expect(next.seq).toBe(41);
});
it("replays the original bowler and switches only for the scheduled replacement", () => {
  const old = startInnings();
  old.bowler = old.bowling[0]!.player = "AUS-7";
  const game = apply(restore(fixture(old), []), ball(old, 41));
  const fresh = ball(currentAttack(game.state), 42);
  expect(() => apply(game, { ...fresh, bowler: "AUS-8" })).toThrow(
    "Inconsistent score",
  );
  const updated = apply(game, fresh);
  expect(updated.feed.map((b) => b.bowler)).toEqual(["AUS-5", "AUS-7"]);
  expect(
    updated.state.bowling
      .filter((row) => row.legalBalls)
      .map((row) => [row.player, row.runs]),
  ).toEqual([
    ["AUS-5", 1],
    ["AUS-7", 1],
  ]);
});
it("advances to the chase and the next cycle using the same reducer", () => {
  let game = restore(fixture(), []);
  for (let n = 41; n <= 50; n++)
    game = apply(
      game,
      ball(game.state, n, { kind: "wicket", dismissal: "LBW" }),
    );
  expect(game.state).toMatchObject({ target: 1, innings: 2 });
  game = apply(game, ball(game.state, 51));
  expect(game.state).toMatchObject({
    cycle: 2,
    innings: 1,
    runs: 0,
    previousResult: { winner: "AUS" },
  });
});

class Socket {
  static active: Socket[] = [];
  closed = false;
  onopen = () => {};
  onclose = () => {};
  onmessage: (event: { data: string }) => void = () => {};
  constructor(public url: URL) {
    Socket.active.push(this);
  }
  close() {
    this.closed = true;
  }
  send(ball: Ball) {
    this.onmessage({ data: JSON.stringify(ball) });
  }
}
function setup() {
  vi.useFakeTimers();
  Socket.active = [];
  const events = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  vi.stubGlobal("window", events);
  vi.stubGlobal("location", {
    href: "https://example.org",
    protocol: "https:",
  });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("WebSocket", Socket);
  const later = ball(startInnings(), 41);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => ({
      ok: true,
      json: async () =>
        path.includes("since") ? { balls: [later] } : { matches: [fixture()] },
    })),
  );
  let view: View = { status: "Connecting" };
  const start = () =>
    follow((next) => {
      view = next;
    });
  return {
    events,
    start,
    view: () => view,
    latest: () => Socket.active.at(-1)!,
  };
}
it("invalidates windows and standings independently without advancing the ball cursor", async () => {
  const f = setup();
  const stop = f.start();
  await vi.advanceTimersByTimeAsync(0);
  const socket = f.latest();
  socket.onopen();
  const version = f.view().boardVersion!;
  socket.onmessage({
    data: JSON.stringify({ type: "prediction_window", matchId: "demo" }),
  });
  expect(f.view().windowVersion).toBe(2);
  expect(f.view().boardVersion).toBe(version);
  socket.onmessage({
    data: JSON.stringify({ type: "leaderboard_updated", matchId: "demo" }),
  });
  expect(f.view().boardVersion).toBe(version + 1);
  expect(f.view().game!.seq).toBe(40);
  socket.onclose();
  await vi.advanceTimersByTimeAsync(500);
  expect(f.latest().url.searchParams.get("since")).toBe("40");
  f.latest().onopen();
  expect(f.view().boardVersion).toBe(version + 2);
  stop();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("merges chat, commentary and summaries without advancing the delivery cursor", async () => {
  const f = setup();
  const stop = f.start();
  await vi.advanceTimersByTimeAsync(0);
  const socket = f.latest();
  socket.onopen();
  const emit = (message: object) =>
    socket.onmessage({ data: JSON.stringify({ matchId: "demo", ...message }) });
  const chat = {
    type: "chat",
    message: { cycle: 1, id: "1", name: "fan", text: "Hi" },
  };
  emit(chat);
  emit(chat);
  emit({ type: "summary", cycle: 1, innings: 1 });
  emit({ type: "commentary", seq: 8, source: "ai", commentary: "Archived." });
  expect(f.view().game?.archivedLines?.get(8)).toBe("Archived.");
  emit({ type: "commentary", seq: 41, source: "ai", commentary: "Early." });
  expect(f.view().game?.seq).toBe(40);
  expect(f.view().messages).toHaveLength(1);
  expect(f.view().summaryVersion).toBe(1);
  socket.send(ball(startInnings(), 41));
  expect(f.view().game?.feed[0]?.commentary).toBe("Early.");
  emit({ type: "commentary", seq: 41, source: "ai", commentary: "Latest." });
  expect(f.view().game?.feed).toHaveLength(1);
  expect(f.view().game?.feed[0]?.commentary).toBe("Latest.");
  socket.onclose();
  await vi.advanceTimersByTimeAsync(550);
  expect(f.latest().url.searchParams.get("since")).toBe("41");
  stop();
});
it("hands off the snapshot cursor, ignores stale handlers and replays after a gap", async () => {
  const f = setup();
  f.start()();
  const stop = f.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(Socket.active.length).toBe(1);
  const first = f.latest();
  expect(first.url.protocol).toBe("wss:");
  expect(first.url.searchParams.get("since")).toBe("40");
  expect(f.view().game?.feed).toHaveLength(0);
  first.onopen();
  first.send(ball(startInnings(), 41));
  first.send(ball(startInnings(), 43));
  expect(f.view().status).toBe("Reconnecting");
  expect(first.closed).toBe(true);
  await vi.advanceTimersByTimeAsync(450);
  expect(f.latest().url.searchParams.get("since")).toBe("41");
  first.onopen();
  expect(f.view().status).not.toBe("Live");
  f.latest().onopen();
  expect(f.view().status).toBe("Live");
  stop();
  expect(f.latest().closed).toBe(true);
});
it("suspends while offline and removes listeners and retry timers", async () => {
  const f = setup();
  const stop = f.start();
  await vi.advanceTimersByTimeAsync(0);
  f.events.dispatchEvent(new Event("offline"));
  expect(f.view().status).toBe("Offline");
  expect(f.latest().closed).toBe(true);
  f.events.dispatchEvent(new Event("online"));
  expect(Socket.active).toHaveLength(2);
  f.latest().onclose();
  stop();
  f.events.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(1000);
  expect(Socket.active).toHaveLength(2);
});

it("keeps writes gated until reconnect reaches the server watermark, ignoring duplicate replay", async () => {
  const f = setup();
  const stop = f.start();
  await vi.advanceTimersByTimeAsync(0);
  f.latest().onopen();
  f.events.dispatchEvent(new Event("offline"));
  const earlier = f.view().game!.savedAt!;
  const state = startInnings();
  const event = ball(state, 41);
  const next = score(state, { kind: "legal", runs: 1 }).next;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ matches: [fixture(next, 41)], balls: [] }),
    ),
  );
  f.events.dispatchEvent(new Event("online"));
  f.latest().onopen();
  await vi.advanceTimersByTimeAsync(10);
  expect(f.view().status).toBe("Reconnecting");
  f.latest().send(event);
  f.latest().send(event);
  expect(f.view().status).toBe("Live");
  expect(f.view().game!.savedAt).toBeGreaterThan(earlier);
  expect(f.view().game!.feed).toHaveLength(1);
  stop();
});
