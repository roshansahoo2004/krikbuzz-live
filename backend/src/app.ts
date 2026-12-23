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

export function redisClient(url: string) {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      reconnectStrategy: (attempt) =>
        attempt >= 5 ? false : Math.min(1000, 100 * (attempt + 1)),
    },
  });
  client.on("error", () => console.error("Redis connection error"));
  return client;
}
export function createApp(
  config: ReturnType<typeof readConfig>,
  db: PrismaClient,
  redis: ReturnType<typeof redisClient>,
  prefix = "krikbuzz:auth:",
  simulator = new Simulator(db, config.SIMULATOR_INTERVAL_MS),
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet(), cors({ origin: config.CORS_ORIGINS }));
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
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
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    authRouter(db, config.JWT_SECRET),
  );
  app.use("/api/matches", matches(db, config.JWT_SECRET, simulator));
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  app.use(errorHandler);
  return app;
}
