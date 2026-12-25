import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import request from "supertest";
import { generateVAPIDKeys } from "web-push";
import { createApp, redisClient } from "../src/app.js";
import { database } from "../src/database.js";
import { readConfig } from "../src/config.js";
import { Simulator } from "../src/simulator.js";
import { drainPush, type Send, transport, vapid } from "../src/push.js";

const keys = generateVAPIDKeys();
const config = {
  ...readConfig(),
  VAPID_PUBLIC_KEY: keys.publicKey,
  VAPID_PRIVATE_KEY: keys.privateKey,
  VAPID_SUBJECT: "mailto:test@example.org",
};
const schema = "test_" + randomUUID().replaceAll("-", "");
const url = new URL(config.DATABASE_URL);
url.searchParams.set("schema", schema);
const db = database(url.href),
  other = database(url.href),
  redis = redisClient(config.REDIS_URL);
const writer = new Simulator(db, 2000, undefined, () => 0.09);
const send = vi.fn<Send>().mockResolvedValue(201);
const push = "/api/push/";
const sub = {
  endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
  keys: {
    auth: randomBytes(16).toString("base64url"),
    p256dh: generateVAPIDKeys().publicKey,
  },
};
let app: ReturnType<typeof createApp>,
  owner: string,
  outsider: string,
  id: string,
  created = false;
beforeAll(async () => {
  await db.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
  created = true;
  execFileSync(
    process.execPath,
    ["../node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url.href } },
  );
  await redis.connect();
  await writer.initialize();
  app = createApp(
    config,
    db,
    redis,
    schema + ":",
    writer,
    undefined,
    undefined,
    send,
  );
  async function signup() {
    const r = await request(app)
      .post("/api/auth/signup")
      .send({
        name: "Tester",
        email: randomUUID() + "@example.org",
        password: randomUUID(),
      })
      .expect(201);
    return "Bearer " + r.body.token;
  }
  owner = await signup();
  outsider = await signup();
}, 30000);
afterAll(async () => {
  if (redis.isOpen) redis.destroy();
  await other.$disconnect();
  if (created)
    await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  await db.$disconnect();
});
function subscribe(subscription: typeof sub, who = owner) {
  return request(app)
    .post(push + "subscribe")
    .set("Authorization", who)
    .send({ subscription, team: "ALL" });
}
it("exposes only the VAPID public key and requires authentication", async () => {
  expect((await request(app).get(push + "public-key")).body).toEqual({
    publicKey: keys.publicKey,
  });
  expect(vapid({ ...config, VAPID_PRIVATE_KEY: "" })).toBeUndefined();
  await request(app)
    .post(push + "subscribe")
    .send({})
    .expect(401);
});
it.each([
  "http://fcm.googleapis.com/fcm/send/x",
  "https://localhost/test",
  "https://127.0.0.1/x",
  "https://fcm.googleapis.com.evil.test/fcm/send/x",
  "https://fcm.googleapis.com@evil.test/fcm/send/x",
  "https://fcm.googleapis.com/fcm/send/../admin",
  "https://fcm.googleapis.com:8080/fcm/send/x",
  "https://fcm.googleapis.com/fcm/send/x?url=private",
])("rejects unsafe destination %s", async (endpoint) => {
  await subscribe({ ...sub, endpoint }).expect(400);
});
it("rejects invalid curve keys and missing auth", async () => {
  await subscribe({
    ...sub,
    keys: { ...sub.keys, p256dh: Buffer.alloc(65).toString("base64url") },
  }).expect(400);
  await subscribe({ ...sub, keys: { ...sub.keys, auth: "" } }).expect(400);
});
it("starts after existing wickets, registers idempotently and conceals devices from other users", async () => {
  await writer.deliver("admin");
  id = (await subscribe(sub).expect(201)).body.id;
  expect((await subscribe(sub).expect(201)).body.id).toBe(id);
  expect(await drainPush(db, send)).toBe(0);
  await subscribe(sub, outsider).expect(409);
  expect(
    (
      await request(app)
        .get(push + "preferences")
        .set("Authorization", outsider)
    ).body.devices,
  ).toEqual([]);
  const r = await request(app)
    .get(push + "preferences")
    .set("Authorization", owner);
  expect(Object.keys(r.body.devices[0]).sort()).toEqual([
    "fingerprint",
    "id",
    "team",
  ]);
  await request(app)
    .patch(push + "preferences")
    .set("Authorization", outsider)
    .send({ id, team: "IND" })
    .expect(404);
  await request(app)
    .delete(push + "subscribe")
    .set("Authorization", outsider)
    .send({ id })
    .expect(404);
  await request(app)
    .post(push + "test")
    .set("Authorization", outsider)
    .send({ id })
    .expect(404);
});
it("sends encrypted VAPID requests without redirects and limits test notifications", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  try {
    const d = await db.pushDevice.findUniqueOrThrow({ where: { id } });
    await transport(vapid(config)!)(d, {
      title: "Test",
      body: "Test",
      tag: "test",
      expires: Date.now() + 10000,
    });
    const init = fetch.mock.calls[0]![1];
    expect(init.redirect).toBe("error");
    expect(init.headers.Authorization).toMatch(/^vapid /);
    expect(init.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(init.body).toBeInstanceOf(Uint8Array);
  } finally {
    vi.unstubAllGlobals();
  }
  for (const status of [200, 200, 429])
    await request(app)
      .post(push + "test")
      .set("Authorization", owner)
      .send({ id })
      .expect(status);
  send.mockClear();
});
it("filters by batting team and never sends a rolled-back wicket", async () => {
  const filter = (team: string) =>
    request(app)
      .patch(push + "preferences")
      .set("Authorization", owner)
      .send({ id, team });
  await filter("AUS").expect(200);
  await writer.deliver("admin");
  expect(await drainPush(db, send)).toBe(0);
  await filter("IND").expect(200);
  await db.$executeRaw`ALTER TABLE "Match" ADD CONSTRAINT test_rollback CHECK ("lastSeq" <= 2)`;
  try {
    await expect(writer.deliver("admin")).rejects.toThrow();
    expect(await drainPush(other, send)).toBe(0);
  } finally {
    await db.$executeRaw`ALTER TABLE "Match" DROP CONSTRAINT test_rollback`;
  }
  expect(send).not.toHaveBeenCalled();
});
it("leases once across instances and leaves simulation independent of a stalled provider", async () => {
  await writer.deliver("admin");
  let release!: (code: number) => void;
  send.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const running = drainPush(db, send);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(await drainPush(other, send)).toBe(0);
  expect((await writer.deliver("admin"))?.seq).toBe(4);
  release(201);
  await running;
  expect(send.mock.calls[0]![1]).toMatchObject({
    tag: "demo-3",
    title: "WICKET! Suryakumar Yadav dismissed",
    body: expect.stringContaining("Marcus Stoinis"),
  });
});
it("backs off, resumes the same event after a restart and removes gone subscriptions", async () => {
  send.mockRejectedValueOnce(Error());
  expect(await drainPush(other, send)).toBe(1);
  expect(await drainPush(db, send)).toBe(0);
  expect(await db.pushDevice.findUnique({ where: { id } })).toMatchObject({
    pending: 4n,
    attempts: 1,
  });
  await db.pushDevice.update({ where: { id }, data: { dueAt: new Date(0) } });
  await drainPush(db, send);
  expect(send.mock.calls.slice(-2).map((c) => c[1].tag)).toEqual([
    "demo-4",
    "demo-4",
  ]);
  expect(await drainPush(db, send)).toBe(0);
  await writer.deliver("admin");
  send.mockResolvedValueOnce(410);
  await drainPush(db, send);
  expect(await db.pushDevice.count()).toBe(0);
});
it("supports distinct devices, removes a single subscription and ignores stale wickets", async () => {
  const first = await subscribe(sub);
  await subscribe({ ...sub, endpoint: sub.endpoint + "2" }).expect(201);
  expect(await db.pushDevice.count()).toBe(2);
  await request(app)
    .delete(push + "subscribe")
    .set("Authorization", owner)
    .send({ id: first.body.id })
    .expect(200);
  expect(await db.pushDevice.count()).toBe(1);
  await writer.deliver("admin");
  await db.ball.updateMany({ data: { createdAt: new Date(0) } });
  expect(await drainPush(db, send)).toBe(0);
});
