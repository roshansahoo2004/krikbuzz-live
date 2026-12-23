import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { Groq, Unavailable } from "../src/ai.js";
import { moderate } from "../src/community.js";
import {
  Quota,
  duration,
  readLimits,
  retryDelay,
  safeguard,
} from "../src/quota.js";
import { readConfig } from "../src/config.js";
import { redisClient } from "../src/app.js";
import { verifyStages } from "../src/verification.js";
const cfg = {
  ...readConfig(),
  AI_ENABLED: true,
  GROQ_API_KEY: randomUUID(),
  GROQ_MODERATION_MODEL: safeguard,
};
const a = redisClient(cfg.REDIS_URL),
  b = redisClient(cfg.REDIS_URL);
beforeAll(async () => {
  await Promise.all([a.connect(), b.connect()]);
});
afterAll(() => {
  a.destroy();
  b.destroy();
});
function pair() {
  const prefix = randomUUID() + ":";
  return [new Quota(a, prefix), new Quota(b, prefix)] as const;
}
function response(
  output: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(
    status === 200
      ? {
          choices: [{ message: { content: JSON.stringify(output) } }],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 40,
            total_tokens: 160,
          },
        }
      : output,
    { status, headers },
  );
}
const safe = { category: "safe" };
it.each([
  ["1h3m5.3s", 3785300],
  ["150ms", 150],
  ["1.5", 1500],
  ["3m", 180000],
  ["broken", null],
] as const)("parses Groq duration %s", (raw, want) =>
  expect(duration(raw)).toBe(want),
);
it("distinguishes RPD and TPM reset clocks and HTTP-date retry", () => {
  const limits = readLimits(
    new Headers({
      "x-ratelimit-limit-requests": "100",
      "x-ratelimit-limit-tokens": "2000",
      "x-ratelimit-reset-requests": "1h1m",
      "x-ratelimit-reset-tokens": "2.5s",
      "retry-after": new Date(11000).toUTCString(),
    }),
    1000,
  );
  expect(limits).toMatchObject({
    rpd: 100,
    tpm: 2000,
    requestResetAt: 3661000,
    tokenResetAt: 3500,
    retryAfterMs: 10000,
  });
  expect(retryDelay({ ...limits, retryAfterMs: null }, "tpm", 1000)).toBe(2500);
  expect(retryDelay({ ...limits, retryAfterMs: null }, "rpd", 1000)).toBe(
    3660000,
  );
});
it("only admits three simultaneous safeguard reservations across replicas", async () => {
  const [x, y] = pair();
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      (i % 2 ? x : y).admission(safeguard, false, 400, randomUUID()),
    ),
  );
  expect(results.filter((r) => !r.delay)).toHaveLength(3);
  expect(await y.admission(safeguard, false, 0)).toMatchObject({
    rpm: 3,
    rpd: 3,
    tpm: 1200,
    tpd: 1200,
  });
  expect((await y.admission("other", false, 300, randomUUID())).delay).toBe(0);
});
it("reconciles actual usage and reserves a token margin for interactive calls", async () => {
  const [x, y] = pair();
  const id = randomUUID();
  await x.admission("model", false, 7000, id);
  expect((await y.admission("model", true, 350)).delay).toBeGreaterThan(0);
  expect((await y.admission("model", false, 350)).delay).toBe(0);
  await x.record("model", id, 250, 0, 0);
  expect(await y.admission("model", true, 350)).toMatchObject({
    delay: 0,
    tpm: 250,
    tpd: 250,
  });
});
it("honors the verification lease across processes and releases it safely", async () => {
  const [x, y] = pair();
  const release = await x.verification();
  await expect(y.verification()).rejects.toThrow();
  expect((await y.admission("a", true, 300)).delay).toBeGreaterThan(0);
  expect((await y.admission("a", false, 300)).delay).toBe(0);
  await release();
  expect((await y.admission("a", true, 300)).delay).toBe(0);
});
it("sends best-effort JSON to Safeguard, validates approval and blocks inconsistent decisions", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(safe))
    .mockResolvedValueOnce(response({ allowed: true, category: "hate" }))
    .mockResolvedValueOnce(response({ category: "other" }))
    .mockResolvedValueOnce(response({ category: "threat" }));
  const ai = new Groq(cfg, send);
  await moderate(ai, "Cricket!");
  expect(
    JSON.parse(String(send.mock.calls[0]![1]!.body)).response_format.json_schema
      .strict,
  ).toBe(false);
  for (const status of [503, 503, 422])
    await expect(moderate(ai, "Test")).rejects.toMatchObject({ status });
});
it("shares 429 across processes without leaking provider details or blocking other models", async () => {
  const [x, y] = pair();
  const send = vi.fn<typeof fetch>().mockResolvedValue(
    response(
      {
        error: {
          message: "TPM private details",
          code: "rate_limit_exceeded",
        },
      },
      429,
      { "retry-after": "7" },
    ),
  );
  const ai = new Groq(cfg, send, { quota: x });
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(moderate(ai, "Message")).rejects.toMatchObject({
      status: 503,
      retryMs: 7000,
    });
    await expect(
      moderate(new Groq(cfg, send, { quota: y }), "Message"),
    ).rejects.toMatchObject({ status: 503 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await y.observed(safeguard)).toMatchObject({ retryAfterMs: 7000 });
    expect((await y.admission("other", false, 100)).delay).toBe(0);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private details");
    expect(ai.health().recent.moderation).toMatchObject({
      status: 429,
      dimension: "tpm",
      reason: "quota",
    });
  } finally {
    log.mockRestore();
  }
});
it("recovers after the provider deadline", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response({}, 429, { "retry-after": "3" }))
    .mockResolvedValueOnce(response(safe));
  const ai = new Groq(cfg, send);
  vi.useFakeTimers();
  try {
    await expect(moderate(ai, "Test")).rejects.toMatchObject({ status: 503 });
    expect(ai.available("moderation")).toBe(false);
    vi.advanceTimersByTime(3100);
    await moderate(ai, "Test");
    expect(ai.available("moderation")).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
it("reports stage failures independently, bounds retries and respects long cooldowns", async () => {
  const wait = vi.fn(async () => {});
  const fail = vi.fn(async () => {
    throw new Unavailable(2000, false, "quota");
  });
  const results = await verifyStages(
    [
      { name: "a", run: fail },
      {
        name: "b",
        run: async () => {
          throw new Unavailable(60000);
        },
      },
      { name: "c", run: async () => 1 },
    ],
    wait,
  );
  expect(results.map((r) => r.ok)).toEqual([false, false, true]);
  expect(fail).toHaveBeenCalledTimes(2);
  expect(wait).toHaveBeenCalledExactlyOnceWith(2250);
});
it("preserves ten requests per day for interactive use across instances", async () => {
  const prefix = randomUUID() + ":";
  const now = Date.now() - 300000;
  await a.hSet(
    prefix + "m:calls",
    Object.fromEntries(
      Array.from({ length: 90 }, (_, i) => [
        String(i),
        JSON.stringify([now, 100]),
      ]),
    ),
  );
  await a.expire(prefix + "m:calls", 60);
  const quota = new Quota(b, prefix);
  expect((await quota.admission("m", true, 500)).delay).toBeGreaterThan(0);
  expect((await quota.admission("m", false, 500)).delay).toBe(0);
});
it("distinguishes schema generation failure from quota and authentication", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      response({ error: { code: "json_validate_failed" } }, 400),
    );
  const ai = new Groq(cfg, send);
  await expect(moderate(ai, "Test")).rejects.toMatchObject({ status: 503 });
  expect(ai.health().recent.moderation).toMatchObject({
    status: 400,
    reason: "invalid schema",
    code: "json_validate_failed",
  });
  expect(send).toHaveBeenCalledTimes(1);
});
