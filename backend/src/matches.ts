import express, { Router } from "express";
import { once } from "node:events";
import { z } from "zod";
import type { PrismaClient } from "./generated/prisma/client.js";
import { authenticate, requireRole } from "./auth.js";
import { HttpError } from "./errors.js";
import { ballView, matchView, type Simulator } from "./simulator.js";
import {
  cycleQuery,
  entry,
  leaderboard,
  personal,
  readWindow,
  submit,
} from "./predictions.js";

const cursor = z.strictObject({
  since: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(0),
});
export function checkId(id: unknown) {
  if (id !== "demo") throw new HttpError(404, "Match not found");
}

export function matches(
  db: PrismaClient,
  secret: string,
  simulator: Simulator,
) {
  const routes = Router();
  routes.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  routes.get("/", async (_req, res) => {
    const match = await db.match.findUnique({ where: { id: "demo" } });
    if (!match) throw new HttpError(503, "Simulator not initialized");
    res.json({ matches: [matchView(match)] });
  });
  routes.get("/:id/balls", async (req, res) => {
    checkId(req.params.id);
    const { since } = cursor.parse(req.query);
    const match = await db.match.findUnique({
      where: { id: "demo" },
      select: { lastSeq: true },
    });
    if (!match) throw new HttpError(404, "Match not found");
    // Freeze the upper cursor and stream bounded pages of the immutable log.
    let after = BigInt(since);
    res.type("json");
    res.write('{"balls":[');
    while (after < match.lastSeq && !res.destroyed) {
      const rows = await db.ball.findMany({
        where: { matchId: "demo", seq: { gt: after, lte: match.lastSeq } },
        orderBy: { seq: "asc" },
        take: 256,
      });
      if (
        !rows.length ||
        rows.some((row, i) => row.seq !== after + BigInt(i + 1))
      )
        throw new Error("Gap in replay");
      const chunk = rows.map((row) => JSON.stringify(ballView(row))).join(",");
      if (res.destroyed) return;
      const ready = res.write((after === BigInt(since) ? "" : ",") + chunk);
      after = rows.at(-1)!.seq;
      if (!ready)
        await once(res, "drain", { signal: AbortSignal.timeout(30000) });
    }
    res.end("]}");
  });
  const auth = authenticate(db, secret);
  routes.get(
    "/:id/predictions/window",
    (req, res, next) =>
      req.headers.authorization ? auth(req, res, next) : next(),
    async (req, res) => {
      checkId(req.params.id);
      z.strictObject({}).parse(req.query);
      res.json(await readWindow(db, "demo", res.locals.user?.id));
    },
  );
  routes.get(
    "/:id/predictions/me",
    auth,
    requireRole("FAN"),
    async (req, res) => {
      checkId(req.params.id);
      const { cycle } = cycleQuery.parse(req.query);
      res.json(await personal(db, "demo", res.locals.user.id, cycle));
    },
  );
  routes.post(
    "/:id/predictions",
    auth,
    requireRole("FAN"),
    express.json({ limit: "1kb" }),
    async (req, res) => {
      checkId(req.params.id);
      z.strictObject({}).parse(req.query);
      const prediction = await submit(
        db,
        "demo",
        res.locals.user.id,
        entry.parse(req.body),
        req.get("X-Match-Cycle"),
      );
      res.status(201).json({ prediction });
    },
  );
  routes.get("/:id/leaderboard", async (req, res) => {
    checkId(req.params.id);
    const { cycle } = cycleQuery.parse(req.query);
    res.json(await leaderboard(db, "demo", cycle));
  });
  routes.post(
    "/:id/simulate",
    authenticate(db, secret),
    requireRole("ADMIN"),
    express.json({ limit: "1kb" }),
    async (req, res) => {
      checkId(req.params.id);
      z.strictObject({}).parse(req.body ?? {});
      res.json(await simulator.deliver("admin"));
    },
  );
  return routes;
}
