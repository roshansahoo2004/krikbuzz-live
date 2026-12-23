import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { Router, type RequestHandler } from "express";
import type { PrismaClient, Role } from "./generated/prisma/client.js";
import { HttpError } from "./errors.js";

export const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z
    .string()
    .min(8)
    .refine(
      (value) => Buffer.byteLength(value) <= 72 && value.trim().length > 0,
    ),
});
export const registration = credentials.extend({
  name: z.string().trim().min(1).max(80),
});
const publicFields = { id: true, email: true, name: true, role: true } as const;
const issuer = "krikbuzz-api";
const audience = "krikbuzz-live";
const cost = 12;
export const hashPassword = (password: string) => bcrypt.hash(password, cost);

export function authRouter(db: PrismaClient, secret: string) {
  const router = Router();
  const sign = (id: string) =>
    jwt.sign({}, secret, {
      subject: id,
      issuer,
      audience,
      expiresIn: "1h",
      algorithm: "HS256",
    });
  // Spend the same bcrypt work even when the email is unknown.
  const dummy = bcrypt.hashSync(randomBytes(32).toString("hex"), cost);
  router.post("/signup", async (req, res) => {
    const { email, password, name } = registration.parse(req.body);
    const user = await db.user.create({
      data: {
        email,
        name,
        passwordHash: await hashPassword(password),
        role: "FAN",
      },
      select: publicFields,
    });
    res.status(201).json({ token: sign(user.id), user });
  });
  router.post("/login", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const record = await db.user.findUnique({
      where: { email },
      select: { ...publicFields, passwordHash: true },
    });
    const valid = await bcrypt.compare(password, record?.passwordHash ?? dummy);
    if (!record || !valid) throw new HttpError(401, "Invalid credentials");
    const { id, name, role } = record;
    res.json({ token: sign(id), user: { id, email, name, role } });
  });
  return router;
}

const unauthorized = () => new HttpError(401, "Authentication required");
export function authenticate(db: PrismaClient, secret: string): RequestHandler {
  return async (req, res, next) => {
    const token = /^Bearer ([^\s]+)$/i.exec(
      req.get("authorization") ?? "",
    )?.[1];
    if (!token) throw unauthorized();
    let payload;
    try {
      payload = jwt.verify(token, secret, {
        algorithms: ["HS256"],
        issuer,
        audience,
      });
    } catch {
      throw unauthorized();
    }
    if (
      typeof payload === "string" ||
      typeof payload.exp !== "number" ||
      !z.uuid().safeParse(payload.sub).success
    )
      throw unauthorized();
    const user = await db.user.findUnique({
      where: { id: payload.sub },
      select: publicFields,
    });
    if (!user) throw unauthorized();
    res.locals.user = user;
    next();
  };
}
export function requireRole(role: Role): RequestHandler {
  return (_req, res, next) => {
    if (!res.locals.user) throw unauthorized();
    if (res.locals.user.role !== role) throw new HttpError(403, "Forbidden");
    next();
  };
}
