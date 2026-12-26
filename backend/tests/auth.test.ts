import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createApp, redisClient } from "../src/app.js";
import { authenticate, requireRole } from "../src/auth.js";
import { errorHandler } from "../src/errors.js";
import { readConfig } from "../src/config.js";
import { database } from "../src/database.js";

const config = readConfig();
const db = database(config.DATABASE_URL);
const redis = redisClient(config.REDIS_URL);
const key = randomUUID();
const email = key + "@example.com";
const password = randomUUID();
const fan = { email, password, name: "Asha" };
const signup = "/api/auth/signup";
const login = "/api/auth/login";
let api: ReturnType<typeof createApp>;
let token: string;
let id: string;
const guarded = express();
guarded.use(authenticate(db, config.JWT_SECRET));
guarded.get("/admin", requireRole("ADMIN"), (_req, res) => {
  res.sendStatus(204);
});
guarded.use(errorHandler);

beforeAll(async () => {
  await redis.connect();
  api = createApp(config, db, redis, key + ":");
  const response = await request(api)
    .post(signup)
    .send({ ...fan, email: " " + email.toUpperCase() + " " })
    .expect(201);
  token = response.body.token;
  id = response.body.user.id;
  expect(response.body).toEqual({
    token: expect.any(String),
    user: { id: expect.any(String), email, name: fan.name, role: "FAN" },
  });
}, 15000);
afterAll(async () => {
  if (redis.isOpen) redis.destroy();
  try {
    await db.user.deleteMany({
      where: { email: { in: [email, "other-" + email, "admin-" + email] } },
    });
  } finally {
    await db.$disconnect();
  }
});

function production() {
  return {
    NODE_ENV: "production",
    JWT_SECRET: randomUUID() + randomUUID(),
    DATABASE_URL: "postgresql://app:" + randomUUID() + "@postgres:5432/db",
    REDIS_URL: "redis://:" + randomUUID() + "@redis:6379",
    CORS_ORIGINS: "https://cricket.example.org",
    TRUST_PROXY_HOPS: "1",
  };
}
it("requires independent secrets and explicit HTTPS origins in production", () => {
  const env = production();
  expect(readConfig(env).TRUST_PROXY_HOPS).toBe(1);
  for (const override of [
    { JWT_SECRET: "0".repeat(64) },
    { GROQ_API_KEY: env.JWT_SECRET },
    { TRUST_PROXY_HOPS: "8" },
    { CORS_ORIGINS: "https://*.example.org" },
    { CORS_ORIGINS: "http://example.org" },
  ]) {
    expect(() => readConfig({ ...env, ...override })).toThrow();
  }
});
it("requires authenticated encrypted connections to external data stores", () => {
  const env = production(),
    db = env.DATABASE_URL.replace("@postgres", "@db.example.org"),
    cache = env.REDIS_URL.replace("@redis", "@cache.example.org");
  expect(() => readConfig({ ...env, DATABASE_URL: db })).toThrow(/PostgreSQL/);
  expect(() => readConfig({ ...env, REDIS_URL: cache })).toThrow(/Redis/);
  expect(() =>
    readConfig({ ...env, REDIS_URL: "rediss://cache.example.org" }),
  ).toThrow(/Redis/);
  expect(() =>
    readConfig({
      ...env,
      DATABASE_URL: db + "?sslmode=verify-full",
      REDIS_URL: cache.replace("redis:", "rediss:"),
    }),
  ).not.toThrow();
});
it("keeps liveness independent of failed readiness without exposing dependency errors", async () => {
  const ping = vi
    .spyOn(redis, "ping")
    .mockRejectedValueOnce(Error("internal connection details"));
  try {
    await request(api)
      .get("/api/ready")
      .expect(503, { status: "unavailable" })
      .expect("Cache-Control", "no-store");
    await request(api).get("/api/health").expect(200, { status: "ok" });
  } finally {
    ping.mockRestore();
  }
});
it("does not allow arbitrary web origins or cache API responses", async () => {
  const res = await request(api)
    .get("/api/health")
    .set("Origin", "https://untrusted.example")
    .expect("Cache-Control", "no-store");
  expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  await request(api)
    .get("/api/health")
    .set("Origin", config.CORS_ORIGINS[0]!)
    .expect("Access-Control-Allow-Origin", config.CORS_ORIGINS[0]!);
});
it("serves exactly the health contract", async () => {
  await request(api)
    .get("/api/health")
    .expect(200, { status: "ok" })
    .expect("X-Content-Type-Options", "nosniff");
});
it("normalizes signup and persists a bcrypt hash", async () => {
  const record = await db.user.findUniqueOrThrow({ where: { email } });
  expect(record.id).toBe(id);
  expect(await bcrypt.compare(password, record.passwordHash)).toBe(true);
  expect(jwt.verify(token, config.JWT_SECRET)).toMatchObject({ sub: id });
});
it("logs in without leaking hash or secret", async () => {
  const response = await request(api)
    .post(login)
    .send({ email, password })
    .expect(200);
  expect(response.body).toEqual({
    token: expect.any(String),
    user: { id, email, name: fan.name, role: "FAN" },
  });
  expect(JSON.stringify(jwt.decode(response.body.token))).not.toContain(
    "password",
  );
});
it("rejects a normalized duplicate", async () => {
  await request(api).post(signup).send(fan).expect(409);
});
it.each([
  { email: "abc" },
  { password: "short" },
  { password: "🔥".repeat(19) },
])("rejects invalid credentials %#", async (input) => {
  await request(api)
    .post(signup)
    .send({ ...fan, ...input })
    .expect(400);
});
it("rejects incorrect passwords with the same message as unknown accounts", async () => {
  const invalid = await request(api)
    .post(login)
    .send({ email, password: randomUUID() })
    .expect(401);
  await request(api)
    .post(login)
    .send({ email: "other-" + email, password })
    .expect(401, invalid.body);
});
it("rejects public role assignment", async () => {
  await request(api)
    .post(signup + "?role=ADMIN")
    .send({ ...fan, email: "other-" + email, role: "ADMIN" })
    .expect(400);
  expect(await db.user.count({ where: { email: "other-" + email } })).toBe(0);
  const response = await request(api)
    .post(signup + "?role=ADMIN")
    .send({ ...fan, email: "other-" + email })
    .expect(201);
  expect(response.body.user.role).toBe("FAN");
});
it("rejects missing tokens", async () => {
  await request(guarded).get("/admin").expect(401);
});
it("rejects invalid tokens", async () => {
  await request(guarded)
    .get("/admin")
    .auth("invalid", { type: "bearer" })
    .expect(401);
});
it("rejects expired tokens", async () => {
  const expired = jwt.sign({}, config.JWT_SECRET, {
    subject: id,
    issuer: "krikbuzz-api",
    audience: "krikbuzz-live",
    expiresIn: -1,
  });
  await request(guarded)
    .get("/admin")
    .auth(expired, { type: "bearer" })
    .expect(401);
});
it("checks the current role for a valid token", async () => {
  await request(guarded)
    .get("/admin")
    .auth(token, { type: "bearer" })
    .expect(403);
  await db.user.update({ where: { id }, data: { role: "ADMIN" } });
  try {
    await request(guarded)
      .get("/admin")
      .auth(token, { type: "bearer" })
      .expect(204);
  } finally {
    await db.user.update({ where: { id }, data: { role: "FAN" } });
  }
});
it("shares the IP limit across signup and login", async () => {
  const limited = createApp(config, db, redis, key + ":limit:");
  for (let i = 0; i < 20; i++)
    await request(limited).post(login).send({}).expect(400);
  await request(limited).post(signup).send({}).expect(429);
});

it("seeds a new admin without promoting an existing fan", async () => {
  const adminEmail = "admin-" + email;
  const adminPassword = randomUUID();
  function seed(target: string) {
    return spawnSync(process.execPath, ["--import", "tsx", "src/seed.ts"], {
      env: {
        ...process.env,
        ADMIN_EMAIL: target,
        ADMIN_NAME: "Test Admin",
        ADMIN_PASSWORD: adminPassword,
      },
      timeout: 10000,
    }).status;
  }
  expect(seed(adminEmail)).toBe(0);
  const response = await request(api)
    .post(login)
    .send({ email: adminEmail, password: adminPassword })
    .expect(200);
  await request(guarded)
    .get("/admin")
    .auth(response.body.token, { type: "bearer" })
    .expect(204);
  expect(seed(email)).toBe(1);
  expect((await db.user.findUniqueOrThrow({ where: { id } })).role).toBe("FAN");
}, 25000);
