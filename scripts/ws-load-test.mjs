import process from "node:process";
import console from "node:console";
import { fork } from "node:child_process";
import { URL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import WebSocket from "ws";

const env = process.env;
const http = env.HTTP_URL || "http://127.0.0.1:4000";
const endpoints = (env.WS_URL || http.replace(/^http/, "ws") + "/ws").split(
  ",",
);
const id = env.MATCH_ID || "demo";
const count = Number(env.CLIENTS || 50);
const deliveries = Number(env.DELIVERIES || 10);
const reconnect = Number(env.RECONNECT || 0);
const timeout = Number(env.TIMEOUT_MS || 10000);
const offset = Number(env.CLOCK_OFFSET_MS || 0);
const local = env.LOCAL === "1";
const servers = [];
const commits = new Map();
async function startLocal(endpoint) {
  const port = new URL(endpoint).port;
  const child = fork("dist/server.js", [], {
    cwd: "backend",
    env: { ...env, PORT: port, WS_TIMING: "1" },
  });
  servers.push(child);
  child.on("message", (m) => {
    if (m.seq) commits.set(m.seq, { at: m.at, port });
  });
  const [message] = await Promise.race([
    once(child, "message", { signal: globalThis.AbortSignal.timeout(timeout) }),
    once(child, "exit").then(() => {
      throw Error("Server exited");
    }),
  ]);
  if (!message.ready) throw Error("Server not ready");
}
if (
  ![count, deliveries, timeout].every(
    (n) => Number.isSafeInteger(n) && n > 0,
  ) ||
  !Number.isInteger(reconnect) ||
  reconnect < 0 ||
  reconnect >= count ||
  (reconnect && deliveries < 7) ||
  !Number.isFinite(offset)
)
  throw Error("Invalid test parameters");
let attempts = 0,
  connected = 0,
  unexpected = 0;
const peers = Array.from({ length: count }, (_, index) => ({
  index,
  events: [],
  cursor: 0,
  ws: null,
  replayUntil: 0,
}));

async function read(path) {
  const res = await globalThis.fetch(http + "/api/matches" + path, {
    signal: globalThis.AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw Error("HTTP " + res.status);
  return res.json();
}
async function snapshot() {
  return (await read("")).matches.find((m) => m.id === id).lastSeq;
}
async function connect(peer, rejoining = false) {
  attempts++;
  const url = new URL(
    endpoints[(peer.index + Number(rejoining)) % endpoints.length],
  );
  url.searchParams.set("matchId", id);
  url.searchParams.set("since", String(peer.cursor));
  const ws = new WebSocket(url, { handshakeTimeout: timeout });
  peer.ws = ws;
  ws.on("error", (err) => console.error(err.message));
  ws.on("close", () => {
    if (peer.ws === ws) unexpected++;
  });
  ws.on("message", (raw) => {
    const at = local
      ? Number(process.hrtime.bigint() / 1000n) / 1000
      : Date.now();
    const ball = JSON.parse(raw.toString());
    if (
      ball.type !== "ball" ||
      ball.matchId !== id ||
      !Number.isSafeInteger(ball.seq)
    )
      throw Error("Invalid event");
    peer.events.push({ ball, at });
    if (ball.seq === peer.cursor + 1) peer.cursor = ball.seq;
  });
  await once(ws, "open");
  connected++;
}
function disconnect(peer) {
  const ws = peer.ws;
  peer.ws = null;
  ws?.terminate();
}
async function reach(seq, group) {
  const deadline = Date.now() + timeout + deliveries * 3000;
  while (
    group.some((peer) => peer.cursor < seq) &&
    Date.now() < deadline &&
    !unexpected
  )
    await sleep(20);
}

try {
  if (local) await Promise.all(endpoints.map(startLocal));
  const initial = await snapshot();
  await Promise.all(
    peers.map((peer) => {
      peer.cursor = initial;
      return connect(peer);
    }),
  );
  const start = await snapshot();
  const end = start + deliveries;
  if (reconnect) {
    const offline = peers.slice(0, reconnect);
    await reach(start + 3, peers);
    offline.forEach(disconnect);
    await reach(start + 5, peers.slice(reconnect));
    const cutoff = await snapshot();
    for (const p of offline) p.replayUntil = cutoff;
    console.log(
      "Reconnect",
      reconnect,
      "clients after",
      offline[0].cursor,
      "through",
      cutoff,
    );
    await Promise.all(offline.map((peer) => connect(peer, true)));
  }
  await reach(end, peers);
  await sleep(200);
  const truth = (
    await read("/" + encodeURIComponent(id) + "/balls?since=" + start)
  ).balls.filter((b) => b.seq <= end);
  if (
    truth.length !== deliveries ||
    truth.some((b, i) => b.seq !== start + i + 1)
  )
    throw Error("Incomplete database history");
  let missing = 0,
    duplicates = 0,
    outOfOrder = 0,
    mismatches = 0,
    actual = 0,
    replayed = 0;
  const latency = [];
  for (const peer of peers) {
    const seen = new Set();
    let last = start;
    for (const { ball, at } of peer.events) {
      if (ball.seq <= start || ball.seq > end) continue;
      actual++;
      if (seen.has(ball.seq)) duplicates++;
      if (ball.seq < last) outOfOrder++;
      seen.add(ball.seq);
      last = ball.seq;
      const expected = truth[ball.seq - start - 1];
      // Commentary may finish between the live frame and the history read.
      // Only a fallback -> AI upgrade can differ. All delivery data is immutable.
      const comparable =
        ball.source === "fallback" && expected.source === "ai"
          ? {
              ...ball,
              source: expected.source,
              commentary: expected.commentary,
            }
          : ball;
      if (!isDeepStrictEqual(comparable, expected)) mismatches++;
      if (
        peer.index < reconnect &&
        ball.seq > start + 3 &&
        ball.seq <= peer.replayUntil
      )
        replayed++;
      else {
        const origin = local
          ? commits.get(ball.seq)?.at
          : Date.parse(expected.timestamp) + offset;
        if (!Number.isFinite(origin))
          throw Error("Unknown writer. Stop other backends for LOCAL mode.");
        latency.push(Math.round((at - origin) * 1000) / 1000);
      }
    }
    missing += deliveries - seen.size;
  }
  latency.sort((a, b) => a - b);
  const percentile = (p) => latency[Math.ceil(p * latency.length) - 1];
  const over1000 = latency.filter((n) => n > 1000).length;
  const intervals = truth
    .slice(1)
    .map((b, i) => Date.parse(b.timestamp) - Date.parse(truth[i].timestamp));
  if (local)
    console.log(
      "Writer ports",
      truth.map((b) => commits.get(b.seq)?.port),
    );
  console.log(
    JSON.stringify({
      clients: count,
      endpoints: endpoints.length,
      attempts,
      connected,
      unexpected,
      first: start + 1,
      last: end,
      deliveries,
      expected: count * deliveries,
      actual,
      missing,
      duplicates,
      outOfOrder,
      mismatches,
      replayed,
      live: latency.length,
      latencyMs: {
        min: latency[0],
        median: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: latency.at(-1),
        over1000,
      },
      intervals,
    }),
  );
  if (
    missing ||
    duplicates ||
    outOfOrder ||
    mismatches ||
    unexpected ||
    over1000 ||
    (env.CHECK_INTERVALS === "1" && intervals.some((ms) => ms > 3000)) ||
    latency[0] < 0 ||
    replayed < 2 * reconnect ||
    actual !== count * deliveries
  )
    process.exitCode = 1;
  if (local && servers.length === 2 && env.FAILOVER === "1") {
    peers.forEach(disconnect);
    const lastWriter = commits.get(end).port;
    servers[endpoints.findIndex((x) => new URL(x).port === lastWriter)].kill();
    const other = endpoints.find((x) => new URL(x).port !== lastWriter);
    const survivor = new WebSocket(other + "?matchId=demo&since=" + end);
    try {
      const seqs = [];
      survivor.on("message", (raw) =>
        seqs.push(JSON.parse(raw.toString()).seq),
      );
      const deadline = Date.now() + timeout;
      while (seqs.length < 3 && Date.now() < deadline) await sleep(50);
      console.log("Stopped writer", lastWriter, "survivor replay/live", seqs);
      if (
        seqs.length < 3 ||
        seqs.some((s, i) => s !== end + i + 1) ||
        commits.get(end + 3)?.port === lastWriter
      )
        throw Error("Failover failed");
    } finally {
      survivor.terminate();
    }
  }
} finally {
  peers.forEach(disconnect);
  for (const child of servers) if (!child.killed) child.kill();
}
