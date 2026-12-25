import { createHash, createECDH, ECDH, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import express, { Router } from "express";
import { z } from "zod";
import { generateRequestDetails } from "web-push";
import type { PrismaClient, PushDevice } from "./generated/prisma/client.js";
import type { readConfig } from "./config.js";
import type { redisClient } from "./app.js";
import { authenticate } from "./auth.js";
import { limit } from "./community.js";
import { HttpError } from "./errors.js";
import { ballView, type CommittedBall } from "./simulator.js";
import { player } from "./roster.js";
import { teams } from "./cricket.js";

type Config = ReturnType<typeof readConfig>;
const team = z.enum(["IND", "AUS", "ALL"]);
const device = z.strictObject({ id: z.uuid() });
const endpoint = z
  .string()
  .max(2048)
  .refine((value) => {
    // Fixed provider hosts and opaque capability paths only. Never follow redirects.
    if (!/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9_:/=-]+$/.test(value)) return false;
    if (!URL.canParse(value)) return false;
    const { hostname, pathname } = new URL(value);
    return (
      (hostname === "fcm.googleapis.com" &&
        /^\/(fcm\/send|wp)\/[\w:=-]+$/.test(pathname)) ||
      (hostname === "updates.push.services.mozilla.com" &&
        /^\/wpush\/v[12]\/[\w=-]+$/.test(pathname)) ||
      (hostname === "web.push.apple.com" && /^\/[\w=-]+$/.test(pathname))
    );
  });
const encoded = (size: number) =>
  z
    .string()
    .regex(/^[\w-]+$/)
    .refine((s) => {
      const bytes = Buffer.from(s, "base64url");
      return bytes.length === size && bytes.toString("base64url") === s;
    });
const subscription = z.strictObject({
  endpoint,
  expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({
    auth: encoded(16),
    p256dh: encoded(65).refine((k) => {
      try {
        return (
          ECDH.convertKey(Buffer.from(k, "base64url"), "prime256v1").length ===
          65
        );
      } catch {
        return false;
      }
    }),
  }),
});
export function vapid(config: Config) {
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = config;
  if (
    !publicKey ||
    !privateKey ||
    !subject ||
    !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$|^https:\/\/[^\s]+$/.test(subject)
  )
    return;
  try {
    const key = createECDH("prime256v1");
    key.setPrivateKey(Buffer.from(privateKey, "base64url"));
    if (
      key.getPublicKey().toString("base64url") === publicKey &&
      encoded(32).safeParse(privateKey).success
    )
      return { publicKey, privateKey, subject };
  } catch {
    /* Optional feature. Do not log invalid key material. */
  }
}
type Notice = { title: string; body: string; tag: string; expires: number };
export type Send = (d: PushDevice, n: Notice) => Promise<number>;
export function transport(keys: NonNullable<ReturnType<typeof vapid>>): Send {
  let active = 0;
  return async (d, n) => {
    if (active >= 6) return 503;
    active++;
    try {
      const target = subscription.parse({
        endpoint: d.endpoint,
        keys: { p256dh: d.p256dh, auth: d.auth },
      });
      const ttl = Math.min(90, Math.ceil((n.expires - Date.now()) / 1000));
      if (ttl <= 0) return 400;
      const req = generateRequestDetails(target, JSON.stringify(n), {
        vapidDetails: keys,
        TTL: ttl,
        topic: n.tag,
        urgency: "high",
      });
      const response = await fetch(target.endpoint, {
        method: "POST",
        headers: Object.fromEntries(
          Object.entries(req.headers).map(([k, v]) => [k, String(v)]),
        ),
        body: new Uint8Array(req.body),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      return response.status;
    } finally {
      active--;
    }
  };
}
function describe(d: PushDevice) {
  return {
    id: d.id,
    team: d.team,
    fingerprint: createHash("sha256").update(d.endpoint).digest("hex"),
  };
}
export function pushRoutes(
  db: PrismaClient,
  config: Config,
  redis: ReturnType<typeof redisClient>,
  prefix: string,
  send?: Send,
) {
  const keys = vapid(config);
  const deliver = send ?? (keys && transport(keys));
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/public-key", (_req, res) => {
    res.json({ publicKey: keys?.publicKey ?? null });
  });
  router.use(
    authenticate(db, config.JWT_SECRET),
    express.json({ limit: "5kb" }),
  );
  router.get("/preferences", async (_req, res) => {
    const rows = await db.pushDevice.findMany({
      where: { userId: res.locals.user.id },
    });
    res.json({ devices: rows.map(describe) });
  });
  router.post("/subscribe", async (req, res) => {
    const userId: string = res.locals.user.id;
    const { subscription: sub, team: choice } = z
      .strictObject({ subscription, team })
      .parse(req.body);
    if (!keys) throw new HttpError(503, "Wicket notifications are unavailable");
    await limit(redis, prefix + "subscribe:" + userId, 60000, 10, res);
    const saved = await db.$transaction(async (tx) => {
      // Start strictly after the committed match cursor. Serializes registration with the writer.
      const [{ lastSeq }] = await tx.$queryRaw<
        [{ lastSeq: bigint }]
      >`SELECT "lastSeq" FROM "Match" WHERE id='demo' FOR UPDATE`;
      const existing = await tx.pushDevice.findUnique({
        where: { endpoint: sub.endpoint },
      });
      if (existing) {
        if (
          existing.userId !== userId ||
          existing.auth !== sub.keys.auth ||
          existing.p256dh !== sub.keys.p256dh
        )
          throw new HttpError(409, "Subscription already registered");
        return existing;
      }
      if ((await tx.pushDevice.count({ where: { userId } })) >= 10)
        throw new HttpError(409, "Device limit reached");
      return tx.pushDevice.create({
        data: {
          endpoint: sub.endpoint,
          userId,
          ...sub.keys,
          team: choice,
          lastSeq,
        },
      });
    });
    res.status(201).json(describe(saved));
  });
  router.patch("/preferences", async (req, res) => {
    const { id, team: choice } = device.extend({ team }).parse(req.body);
    const userId = res.locals.user.id;
    const updated =
      await db.$executeRaw`UPDATE "PushDevice" SET team=${choice},"lastSeq"=(SELECT "lastSeq" FROM "Match" WHERE id='demo'),pending=NULL,lease=NULL,attempts=0,"dueAt"=now() WHERE id=${id}::uuid AND "userId"=${userId}::uuid`;
    if (!updated) throw new HttpError(404, "Device not found");
    res.json({ id, team: choice });
  });
  router.delete("/subscribe", async (req, res) => {
    const target = z
      .union([device, z.strictObject({ endpoint })])
      .parse(req.body);
    const removed = await db.pushDevice.deleteMany({
      where: { ...target, userId: res.locals.user.id },
    });
    if (!removed.count) throw new HttpError(404, "Device not found");
    res.json({ disabled: true });
  });
  router.post("/test", async (req, res) => {
    const { id } = device.parse(req.body);
    const userId = res.locals.user.id;
    if (!deliver)
      throw new HttpError(503, "Wicket notifications are unavailable");
    const d = await db.pushDevice.findFirst({ where: { id, userId } });
    if (!d) throw new HttpError(404, "Device not found");
    await limit(redis, prefix + "testpush:" + userId, 60000, 2, res);
    const status = await deliver(d, {
      title: "Krikbuzz Live · Test",
      body: "Wicket alerts for the simulated match are enabled.",
      tag: "test",
      expires: Date.now() + 30000,
    }).catch(() => 503);
    if (status === 404 || status === 410) {
      await db.pushDevice.deleteMany({ where: { id, userId } });
      throw new HttpError(410, "Subscription expired. Enable alerts again.");
    }
    if (status < 200 || status >= 300)
      throw new HttpError(503, "Push service unavailable");
    res.json({ accepted: true });
  });
  return router;
}

export function wicketNotice(b: CommittedBall): Notice {
  if (!b.wicket) throw Error("Expected wicket");
  const s = b.scoreboard;
  return {
    title: "WICKET! " + player(b.batter) + " dismissed",
    body:
      "Krikbuzz Live · Simulated · Cycle " +
      b.cycle +
      " · Inn " +
      b.innings +
      " · " +
      teams.find((t) => t.id === s.battingTeam)!.name +
      " " +
      s.runs +
      "/" +
      s.wickets +
      " (" +
      s.overs +
      " ov). " +
      player(b.bowler) +
      " takes the wicket.",
    tag: b.matchId + "-" + b.seq,
    expires: Date.parse(b.timestamp) + 90000,
  };
}

// The indexed committed wicket log is the outbox. Each subscription drains
// it in order with one recoverable lease. No work is created by WS replay.
export async function drainPush(db: PrismaClient, send: Send) {
  const lease = randomUUID();
  const claimed = await db.$queryRaw<
    (PushDevice & { pending: bigint; remaining: number })[]
  >`
 WITH recent AS MATERIALIZED (
 SELECT seq, striker, 90000 - (1000*EXTRACT(EPOCH FROM ((now() AT TIME ZONE 'UTC')-"createdAt")))::int AS remaining FROM "Ball" WHERE "matchId"='demo' AND "wicketKind" IS NOT NULL
 AND "createdAt" > (now() AT TIME ZONE 'UTC') - interval '90 seconds'
 ), chosen AS (
 SELECT d.id,w.seq,w.remaining FROM "PushDevice" d CROSS JOIN LATERAL (
 SELECT seq,remaining FROM recent WHERE seq>d."lastSeq" AND (d.team='ALL' OR d.team=left(striker,3)) ORDER BY seq LIMIT 1
 ) w WHERE d."dueAt"<=now() ORDER BY d."dueAt",d.id LIMIT 4 FOR UPDATE OF d SKIP LOCKED
 )
 UPDATE "PushDevice" d SET pending=c.seq,attempts=CASE WHEN d.pending=c.seq THEN d.attempts+1 ELSE 1 END,
 lease=${lease}::uuid,"dueAt"=now()+interval '20 seconds' FROM chosen c WHERE d.id=c.id RETURNING d.*,c.remaining`;
  await Promise.all(
    claimed.map(async (d) => {
      const where = { id: d.id, lease };
      const ball = await db.ball.findUniqueOrThrow({
        where: { matchId_seq: { matchId: "demo", seq: d.pending } },
      });
      const notice = wicketNotice(ballView(ball));
      notice.expires = Date.now() + d.remaining;
      const status =
        d.attempts > 4 ? 400 : await send(d, notice).catch(() => 503);
      if (status === 404 || status === 410) {
        await db.pushDevice.deleteMany({ where });
        return;
      }
      const retry =
        (status === 408 || status === 429 || status >= 500) && d.attempts < 4;
      const delay = retry
        ? 2000 * 2 ** (d.attempts - 1) + Math.random() * 500
        : 0;
      if (retry)
        await db.$executeRaw`UPDATE "PushDevice" SET lease=NULL,"dueAt"=now()+${delay}*interval '1 millisecond' WHERE id=${d.id}::uuid AND lease=${lease}::uuid`;
      else
        await db.pushDevice.updateMany({
          where,
          data: {
            lease: null,
            dueAt: new Date(0),
            lastSeq: d.pending,
            pending: null,
            attempts: 0,
          },
        });
    }),
  );
  return claimed.length;
}
export function pushWorker(db: PrismaClient, config: Config) {
  const keys = vapid(config);
  if (!keys) return;
  const send = transport(keys);
  const stop = new AbortController();
  const work = (async () => {
    while (!stop.signal.aborted) {
      let count = 0;
      try {
        count = await drainPush(db, send);
      } catch {
        console.error("Push worker delayed");
      }
      await sleep(count === 4 ? 50 : 1000, undefined, {
        signal: stop.signal,
      }).catch(() => {});
    }
  })();
  return () => {
    stop.abort();
    return work;
  };
}
