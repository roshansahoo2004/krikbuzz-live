import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  score,
  startInnings,
  type State,
  type Outcome,
} from "../../backend/src/cricket";
import { apply, type Game, type Ball } from "./live";
import { scoreKey, loadScore, saveScore } from "./offline";
import { speechEngine } from "./voice";
const values = new Map<string, string>();
beforeEach(() => {
  values.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => values.get(k),
    setItem: (k: string, v: string) => values.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

function make(events: Outcome[], cycle = 1) {
  let state: State = startInnings(cycle);
  const rows: Ball[] = [];
  for (const e of events) {
    const { ball, snapshot, next } = score(state, e);
    state = next;
    rows.push({
      ...ball,
      ...snapshot,
      type: "ball",
      matchId: "demo",
      seq: 101 + rows.length,
      batter: ball.striker,
      totalRuns: ball.batRuns + ball.noBalls + ball.wides,
      extras: { wides: ball.wides, noBalls: ball.noBalls },
      wicket: ball.wicketKind ? { kind: ball.wicketKind } : null,
    } as Ball);
  }
  const game: Game = {
    state,
    seq: 100 + rows.length,
    feed: rows.slice().reverse(),
  };
  return { game, rows };
}
const events: Outcome[] = [
  { kind: "wide", completed: 1 },
  { kind: "noBall", runs: 1 },
  { kind: "legal", runs: 4 },
  { kind: "wicket", dismissal: "LBW" },
];
it("rebuilds an offline card with exact scores, identities, extras, timestamp and ordered cursor", () => {
  const { game, rows } = make(events);
  const at = Date.now() - 120000;
  Object.assign(game, { token: "sensitive", messages: ["private"] });
  Object.assign(rows[0]!, { password: "private" });
  Object.assign(game.state.batting[0]!, { token: "sensitive" });
  expect(saveScore(game, rows, at)).toBe(true);
  expect(values.get(scoreKey)).not.toMatch(/sensitive|private/);
  const replay = loadScore()!;
  expect(replay.savedAt).toBe(at);
  expect(replay.state).toMatchObject({
    runs: 8,
    wides: 2,
    noBalls: 1,
    wickets: 1,
  });
  expect(replay.feed.map((b) => b.seq)).toEqual([104, 103, 102, 101]);
  expect(apply(replay, rows.at(-1)!)).toBe(replay);
  expect(
    apply(replay, make([...events, { kind: "legal", runs: 1 }]).rows.at(-1)!)
      .seq,
  ).toBe(105);
});
it("preserves local and AI commentary and milestones during offline reconstruction", () => {
  const { game, rows } = make(events);
  Object.assign(rows[0]!, { source: "fallback", commentary: "Wide!" });
  Object.assign(rows[2]!, {
    source: "ai",
    commentary: "FOUR!",
    detail: { milestones: ["A fifty."], private: "omit" },
  });
  expect(saveScore(game, rows, Date.now())).toBe(true);
  expect(loadScore()?.feed[1]).toMatchObject({
    source: "ai",
    commentary: "FOUR!",
    detail: { milestones: ["A fifty."] },
  });
  expect(loadScore()?.feed[3]).toMatchObject({
    source: "fallback",
    commentary: "Wide!",
  });
  expect(values.get(scoreKey)).not.toContain("omit");
});
it("overwrites a prior cycle and bounds the saved history", () => {
  for (const n of [1, 2]) {
    const { game, rows } = make(events, n);
    expect(saveScore(game, rows, Date.now())).toBe(true);
    expect(loadScore()?.state.cycle).toBe(n);
    expect(saveScore(game, Array(513).fill(rows[0]), Date.now())).toBe(false);
  }
  expect(values.size).toBe(1);
});
it("restores the chase with its completed first innings", () => {
  const { game, rows } = make([
    { kind: "legal", runs: 6 },
    ...Array(10).fill({ kind: "wicket", dismissal: "BOWLED" }),
    { kind: "legal", runs: 2 },
  ]);
  saveScore(game, rows, Date.now());
  expect(loadScore()?.state).toEqual(game.state);
  expect(loadScore()?.feed).toHaveLength(12);
});
it("ignores corrupt, incomplete or incompatible snapshots", () => {
  expect(loadScore()).toBeUndefined();
  values.set(scoreKey, "{");
  expect(loadScore()).toBeUndefined();
  const { game, rows } = make(events);
  saveScore(game, rows, Date.now());
  const data = JSON.parse(values.get(scoreKey)!);
  for (const change of [
    { matchId: "wrong" },
    { seq: 5 },
    { deliveries: [] },
    { figures: {} },
    { identities: [] },
    { at: -1 },
  ]) {
    values.set(scoreKey, JSON.stringify({ ...data, ...change }));
    expect(loadScore()).toBeUndefined();
  }
});
it("provides a standalone manifest and correctly sized local PNGs", () => {
  const manifest = JSON.parse(
    readFileSync("public/manifest.webmanifest", "utf8"),
  );
  expect(manifest).toMatchObject({
    display: "standalone",
    scope: "/",
    start_url: "/#live",
    name: "Krikbuzz Live",
  });
  expect(manifest.icons).toHaveLength(3);
  for (const icon of manifest.icons) {
    const png = readFileSync("public" + icon.src);
    expect(png.toString("ascii", 1, 4)).toBe("PNG");
    expect(png.readUInt32BE(16) + "x" + png.readUInt32BE(20)).toBe(icon.sizes);
  }
  expect(manifest.icons[2].purpose).toBe("maskable");
});
it("never intercepts APIs, foreign origins, custom queries, writes or authorized assets", () => {
  const listeners = new Map();
  const origin = "https://example.org";
  const source = readFileSync("worker.js", "utf8").replace(
    '["__FILES__"]',
    '["/index.html"]',
  );
  runInNewContext(source, {
    URL,
    location: { origin },
    addEventListener: (k: string, f: unknown) => listeners.set(k, f),
    caches: { open: async () => ({ match: () => true }) },
  });
  const intercept = vi.fn();
  for (const request of [
    new Request(origin + "/api/auth/login"),
    new Request(origin + "/api/push/preferences"),
    new Request(origin + "/api/matches"),
    new Request(origin + "/", { headers: { Authorization: "Bearer test" } }),
    new Request(origin + "/?private"),
    new Request(origin + "/", { method: "POST" }),
    new Request("https://other.example.org/"),
  ])
    listeners.get("fetch")({ request, respondWith: intercept });
  expect(intercept).not.toHaveBeenCalled();
  listeners.get("fetch")({
    request: new Request(origin),
    respondWith: intercept,
  });
  expect(intercept).toHaveBeenCalledOnce();
});
it("feature detects speech input without opening a microphone", () => {
  const recognition = vi.fn();
  expect(speechEngine({} as Window)).toBeUndefined();
  expect(
    speechEngine({ webkitSpeechRecognition: recognition } as unknown as Window),
  ).toBe(recognition);
  expect(
    speechEngine({ SpeechRecognition: recognition } as unknown as Window),
  ).toBe(recognition);
  expect(recognition).not.toHaveBeenCalled();
});
it("focuses the existing match on notification click or opens the original match URL", async () => {
  const listeners = new Map();
  const postMessage = vi.fn(),
    focus = vi.fn(),
    openWindow = vi.fn();
  const origin = "https://example.org";
  const clients = {
    matchAll: vi
      .fn()
      .mockResolvedValueOnce([{ url: origin + "/#stats", postMessage, focus }])
      .mockResolvedValueOnce([]),
    openWindow,
  };
  runInNewContext(readFileSync("worker.js", "utf8"), {
    URL,
    location: { origin },
    clients,
    addEventListener: (k: string, f: unknown) => listeners.set(k, f),
  });
  const click = () =>
    new Promise((resolve) =>
      listeners.get("notificationclick")({
        notification: { close: vi.fn() },
        waitUntil: resolve,
      }),
    );
  await click();
  expect(focus).toHaveBeenCalledOnce();
  expect(postMessage).toHaveBeenCalledWith("show-match");
  expect(openWindow).not.toHaveBeenCalled();
  await click();
  expect(openWindow).toHaveBeenCalledWith(origin + "/#live");
});
