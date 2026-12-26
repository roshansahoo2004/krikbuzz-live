import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { createClient } from "redis";
import type { readConfig } from "./config.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { authRouter } from "./auth.js";
import { errorHandler } from "./errors.js";
import { matches } from "./matches.js";
import { Simulator } from "./simulator.js";
import { RouterAI } from "./routing.js";
import type { Provider } from "./ai.js";
import { Quota } from "./quota.js";
import { community } from "./community.js";
import { pushRoutes, type Send } from "./push.js";
import type { Announce } from "./bus.js";

export function redisClient(url: string) {
  let connected = false;
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      reconnectStrategy: (attempt) =>
        !connected && attempt >= 5
          ? false
          : Math.min(3000, 100 * (attempt + 1)),
    },
  });
  client.on("error", () => console.error("Redis connection error"));
  client.on("ready", () => {
    connected = true;
  });
  return client;
}
export function createApp(
  config: ReturnType<typeof readConfig>,
  db: PrismaClient,
  redis: ReturnType<typeof redisClient>,
  prefix = "krikbuzz:auth:",
  simulator = new Simulator(db, config.SIMULATOR_INTERVAL_MS),
  ai: Provider = new RouterAI(config, fetch, { quota: new Quota(redis) }),
  announce: Announce = () => {},
  sendPush?: Send,
) {
  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY_HOPS) app.set("trust proxy", config.TRUST_PROXY_HOPS);
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(
    helmet(),
    cors({
      origin: config.CORS_ORIGINS,
      exposedHeaders: ["Retry-After", "X-Match-Seq"],
    }),
  );
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.get("/api/ready", async (_req, res) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!redis.isReady) throw Error();
      const [match] = await Promise.race([
        Promise.all([
          db.match.findUnique({ where: { id: "demo" }, select: { id: true } }),
          redis.ping(),
        ]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error()), 2000);
        }),
      ]);
      if (!match) throw Error();
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    } finally {
      clearTimeout(timer);
    }
  });
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many authentication attempts" },
    store: new RedisStore({
      prefix,
      sendCommand: (...args: string[]) => redis.sendCommand(args),
    }),
  });
  app.use(
    "/api/auth",
    limiter,
    express.json({ limit: "16kb" }),
    authRouter(db, config.JWT_SECRET),
  );
  app.use("/api/matches", matches(db, config.JWT_SECRET, simulator));
  app.use("/api/push", pushRoutes(db, config, redis, prefix, sendPush));
  app.use(
    "/api/matches",
    community(db, config.JWT_SECRET, redis, ai, announce, prefix),
  );
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  app.use(errorHandler);
  return app;
}
