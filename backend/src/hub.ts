import type { Server, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { PrismaClient } from "./generated/prisma/client.js";
import { ballView, sequence } from "./simulator.js";

type Frame = { seq: number; json: string; changes: string[] };
export function historyStore(db: PrismaClient) {
  return {
    async high(id: string) {
      const match = await db.match.findUnique({
        where: { id },
        select: { lastSeq: true },
      });
      return match ? sequence(match.lastSeq) : null;
    },
    async page(id: string, after: number, through: number) {
      const rows = await db.ball.findMany({
        where: {
          matchId: id,
          seq: { gt: BigInt(after), lte: BigInt(through) },
        },
        orderBy: { seq: "asc" },
        take: 64,
      });
      return rows.map((row) => {
        const ball = ballView(row);
        // Derive invalidations from durable commits, including replay after a Redis gap.
        const changes: string[] = [];
        const signal = (type: string) =>
          JSON.stringify({
            type,
            matchId: id,
            cycle: ball.cycle,
            innings: ball.innings,
            over: ball.over,
          });
        if (ball.firstDelivery || ball.inningsComplete)
          changes.push(signal("prediction_window"));
        if (ball.overComplete || ball.inningsComplete)
          changes.push(signal("leaderboard_updated"));
        return { seq: ball.seq, json: JSON.stringify(ball), changes };
      });
    },
  };
}
type Peer = {
  ws: WebSocket;
  cursor: number;
  busy: boolean;
  alive: boolean;
  updates: boolean;
};
type Room = {
  id: string;
  peers: Set<Peer>;
  high: number;
  reading: boolean;
  dirty: boolean;
  pages: Map<string, Promise<Frame[]>>;
};
type Options = {
  origins: string[];
  maxClients?: number;
  heartbeatMs?: number;
  reconcileMs?: number;
  maxBuffered?: number;
};
function reject(socket: Duplex, status: number) {
  socket.end(
    "HTTP/1.1 " +
      status +
      " Upgrade rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
  );
}

export function attachHub(
  server: Server,
  store: ReturnType<typeof historyStore>,
  options: Options,
) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
  });
  const rooms = new Map<string, Room>();
  let pending = 0;
  let closing = false;

  // Same cursor and target share a query and one JSON serialization per frame.
  function page(room: Room, after: number) {
    const through = Math.min(room.high, after + 64);
    const key = after + "-" + through;
    let read = room.pages.get(key);
    if (!read) {
      read = store
        .page(room.id, after, through)
        .finally(() => room.pages.delete(key));
      room.pages.set(key, read);
    }
    return read;
  }
  async function drain(room: Room, peer: Peer) {
    if (peer.busy || peer.cursor >= room.high) return;
    peer.busy = true;
    const { ws } = peer;
    try {
      while (ws.readyState === WebSocket.OPEN && peer.cursor < room.high) {
        const rows = await page(room, peer.cursor);
        if (!rows.length) throw new Error("Missing page");
        for (const frame of rows) {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (frame.seq !== peer.cursor + 1)
            throw new Error("Missing sequence");
          if (
            ws.bufferedAmount + Buffer.byteLength(frame.json) >
            (options.maxBuffered ?? 512 * 1024)
          ) {
            ws.terminate();
            return;
          }
          ws.send(frame.json);
          peer.cursor = frame.seq;
          if (peer.updates) for (const signal of frame.changes) ws.send(signal);
        }
      }
    } catch {
      console.error("Replay failed", room.id, peer.cursor);
      ws.close(1011, "Retry replay");
    } finally {
      peer.busy = false;
    }
  }

  // A signal during the read requests another pass. A signal during replay
  // raises room.high, which the same single-writer drain checks before exiting.
  async function refresh(room: Room) {
    room.dirty = true;
    if (room.reading) return;
    room.reading = true;
    try {
      while (room.dirty && room.peers.size && !closing) {
        room.dirty = false;
        const high = await store.high(room.id);
        if (high === null) throw new Error("Unknown match");
        room.high = Math.max(room.high, high);
        for (const peer of room.peers) void drain(room, peer);
      }
    } catch {
      console.error("Match reconciliation failed", room.id);
    } finally {
      room.reading = false;
    }
  }
  function notify(id: string) {
    const room = rooms.get(id);
    if (room) void refresh(room);
  }
  function join(ws: WebSocket, id: string, cursor: number, updates: boolean) {
    const room: Room = rooms.get(id) ?? {
      id,
      high: 0,
      peers: new Set(),
      pages: new Map(),
      dirty: false,
      reading: false,
    };
    rooms.set(id, room);
    const peer = { ws, cursor, busy: false, alive: true, updates };
    room.peers.add(peer);
    ws.on("pong", () => {
      peer.alive = true;
    });
    ws.on("error", () => ws.terminate());
    ws.on("message", () => ws.close(1008, "Read only"));
    ws.once("close", () => {
      room.peers.delete(peer);
      if (!room.peers.size) rooms.delete(id);
    });
    // This second read after joining closes the pre-upgrade validation race.
    void refresh(room);
  }
  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    if (closing || pending + wss.clients.size >= (options.maxClients ?? 2000))
      return reject(socket, 503);
    pending++;
    try {
      if (
        req.method !== "GET" ||
        req.headers.upgrade?.toLowerCase() !== "websocket"
      )
        return reject(socket, 400);
      if (req.headers.origin && !options.origins.includes(req.headers.origin))
        return reject(socket, 403);
      if (req.url?.split("?")[0] !== "/ws") return reject(socket, 404);
      const q = new URLSearchParams(req.url.slice(4));
      const id = q.get("matchId");
      const since = q.get("since") ?? "0";
      if (
        !id ||
        q.getAll("matchId").length !== 1 ||
        q.getAll("since").length > 1 ||
        [...q.keys()].some(
          (k) => !["matchId", "since", "updates"].includes(k),
        ) ||
        (q.has("updates") &&
          (q.getAll("updates").length !== 1 || q.get("updates") !== "1")) ||
        !/^\d+$/.test(since) ||
        !Number.isSafeInteger(Number(since))
      )
        return reject(socket, 400);
      if (id !== "demo") return reject(socket, 404);
      const high = await store.high(id);
      if (socket.destroyed) return;
      if (closing) return reject(socket, 503);
      if (high === null) return reject(socket, 404);
      if (Number(since) > high) return reject(socket, 409);
      wss.handleUpgrade(req, socket, head, (ws) =>
        join(ws, id, Number(since), q.has("updates")),
      );
    } catch {
      reject(socket, 503);
    } finally {
      pending--;
    }
  }
  server.on("upgrade", upgrade);
  const reconcile = setInterval(() => {
    for (const room of rooms.values()) void refresh(room);
  }, options.reconcileMs ?? 500);
  const ping = setInterval(() => {
    for (const room of rooms.values())
      for (const peer of room.peers) {
        if (!peer.alive) {
          peer.ws.terminate();
          continue;
        }
        peer.alive = false;
        peer.ws.ping();
      }
  }, options.heartbeatMs ?? 20000);
  return {
    notify,
    update(event: { matchId: string }) {
      const room = rooms.get(event.matchId);
      if (!room || closing) return;
      const json = JSON.stringify(event);
      const bytes = Buffer.byteLength(json);
      for (const { ws, updates } of room.peers) {
        if (!updates || ws.readyState !== WebSocket.OPEN) continue;
        if (ws.bufferedAmount + bytes > (options.maxBuffered ?? 512 * 1024))
          ws.terminate();
        else ws.send(json);
      }
    },
    size: () => wss.clients.size,
    close() {
      closing = true;
      clearInterval(reconcile);
      clearInterval(ping);
      server.off("upgrade", upgrade);
      for (const ws of wss.clients) ws.close(1001, "Server shutdown");
      return new Promise<void>((resolve) => {
        const force = setTimeout(() => {
          for (const ws of wss.clients) ws.terminate();
        }, 1500);
        wss.close(() => {
          clearTimeout(force);
          resolve();
        });
      });
    },
  };
}
