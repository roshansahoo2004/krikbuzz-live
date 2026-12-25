import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { RouterAI } from "../src/routing.js";
import { readConfig } from "../src/config.js";
import { moderate } from "../src/community.js";
import { redisClient } from "../src/app.js";
import { Quota } from "../src/quota.js";
const cfg = {
  ...readConfig(),
  AI_ENABLED: true,
  GROQ_API_KEY: randomUUID(),
  GEMINI_API_KEY: randomUUID(),
  OPENROUTER_API_KEY: randomUUID(),
  AI_TIMEOUT_MS: 600,
};
const intent = z.strictObject({ intent: z.enum(["runs", "score"]) });
const classify = (ai: RouterAI) =>
  ai.run("ask", "Only cricket", { question: "Who leads?" }, intent);
const ok = { intent: "score" };
const chat = (v: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(v) } }] });
const flash = (v: unknown) =>
  Response.json({
    candidates: [
      {
        finishReason: "STOP",
        content: { parts: [{ text: JSON.stringify(v) }] },
      },
    ],
    usageMetadata: {
      promptTokenCount: 20,
      candidatesTokenCount: 4,
      totalTokenCount: 24,
    },
  });
afterEach(() => vi.useRealTimers());
it("refuses paid names, fallback mode and duplicate providers", () => {
  for (const env of [
    { AI_FREE_ONLY: "false" },
    { OPENROUTER_MODEL: "openai/gpt-4" },
    { GEMINI_ASK_MODEL: "paid" },
    { AI_PROVIDER_ORDER: "groq,groq" },
  ]) {
    expect(() => readConfig({ ...process.env, ...env })).toThrow();
  }
  expect(
    readConfig({ ...process.env, OPENROUTER_MODEL: "liquid/lfm-3-1.7b:free" })
      .OPENROUTER_MODEL,
  ).toContain(":free");
});
it("starts with no keys and does not attempt inference", async () => {
  const send = vi.fn<typeof fetch>();
  const ai = new RouterAI(
    { ...cfg, GROQ_API_KEY: "", GEMINI_API_KEY: "", OPENROUTER_API_KEY: "" },
    send,
  );
  expect(ai.enabled).toBe(false);
  await expect(moderate(ai, "A close game")).rejects.toMatchObject({
    status: 503,
  });
  expect(send).not.toHaveBeenCalled();
});
it("serially routes a Groq outage to structured Gemini and reports token counts", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(flash(ok));
  const ai = new RouterAI(cfg, send);
  expect(await classify(ai)).toEqual(ok);
  expect(send).toHaveBeenCalledTimes(2);
  const [url, init] = send.mock.calls[1]!;
  expect(url).toBe(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent",
  );
  expect(
    JSON.parse(String(init!.body)).generationConfig.responseJsonSchema
      .properties.intent.enum,
  ).toEqual(["runs", "score"]);
  const metrics = await ai.metrics();
  expect(metrics.successfulFailovers).toBe(1);
  expect(metrics.providers[1]).toMatchObject({
    name: "gemini",
    promptTokens: 20,
    completionTokens: 4,
  });
  expect(JSON.stringify(metrics)).not.toContain(cfg.GEMINI_API_KEY);
});
it("shares the Gemini reset across tasks and recovers after a cooldown", async () => {
  vi.useFakeTimers();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { error: { details: [{ retryDelay: "4s" }] } },
        { status: 429 },
      ),
    )
    .mockResolvedValueOnce(chat(ok))
    .mockResolvedValueOnce(flash(ok));
  const ai = new RouterAI(
    { ...cfg, AI_ASK_ORDER: ["gemini", "openrouter"] },
    send,
  );
  expect(await classify(ai)).toEqual(ok);
  const request = JSON.parse(String(send.mock.calls[1]![1]!.body));
  expect(request).toMatchObject({
    model: "openrouter/free",
    provider: {
      allow_fallbacks: false,
      require_parameters: true,
      max_price: { completion: 0, prompt: 0 },
    },
  });
  expect(request.models).toBeUndefined();
  expect((await ai.metrics()).providers[1]!.available.summary).toBe(false);
  vi.advanceTimersByTime(4010);
  expect(await classify(ai)).toEqual(ok);
  expect(send).toHaveBeenCalledTimes(3);
});
it("uses a pinned free model without requiring native schema support, checks data anyway", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(chat({ intent: "execute SQL" }));
  const ai = new RouterAI(
    {
      ...cfg,
      AI_ASK_ORDER: ["openrouter"],
      OPENROUTER_MODEL: "liquid/lfm-3-1.7b:free",
    },
    send,
  );
  await expect(classify(ai)).rejects.toMatchObject({
    reason: "invalid schema",
  });
  expect(String(send.mock.calls[0]![1]!.body)).toContain(
    "Return only JSON matching",
  );
});
it("caps outages to one attempt per provider and enforces the overall timeout", async () => {
  const send = vi.fn<typeof fetch>(
    (_, opts) =>
      new Promise((_, reject) =>
        opts!.signal!.addEventListener("abort", () => reject(Error())),
      ),
  );
  const ai = new RouterAI({ ...cfg, AI_TIMEOUT_MS: 300 }, send);
  const t = Date.now();
  await expect(classify(ai)).rejects.toMatchObject({ reason: "timeout" });
  expect(Date.now() - t).toBeLessThan(850);
  expect(send.mock.calls.length).toBeLessThanOrEqual(3);
  expect(ai.available("ask")).toBe(false);
});
it("stops permanently on credential rejection across workers until credentials change", async () => {
  const redis = redisClient(cfg.REDIS_URL);
  await redis.connect();
  try {
    const prefix = randomUUID() + ":";
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(flash(ok));
    const worker = (key = cfg.GEMINI_API_KEY) =>
      new RouterAI(
        { ...cfg, GEMINI_API_KEY: key, AI_ASK_ORDER: ["gemini"] },
        send,
        { quota: new Quota(redis, prefix) },
      );
    await expect(classify(worker())).rejects.toMatchObject({ permanent: true });
    await expect(classify(worker())).rejects.toMatchObject({ permanent: true });
    expect(await classify(worker(randomUUID()))).toEqual(ok);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    redis.destroy();
  }
});
it("shares OpenRouter account reservations across model IDs without blocking Groq", async () => {
  const redis = redisClient(cfg.REDIS_URL);
  await redis.connect();
  try {
    const q = new Quota(redis, randomUUID() + ":");
    await q.admission("openrouter:openrouter/free", false, 250, randomUUID());
    expect((await q.admission("openrouter:x/y:free", false, 1)).rpd).toBe(1);
    expect((await q.admission("groq", false, 1)).rpd).toBe(0);
  } finally {
    redis.destroy();
  }
});
it.each([
  Response.json({ promptFeedback: { blockReason: "SAFETY" } }),
  flash({ allowed: true, category: "hate" }),
  flash({ allowed: true }),
  new Response(null, { status: 503 }),
])(
  "fails closed without consulting a random moderator %#",
  async (response) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(response);
    await expect(
      moderate(new RouterAI({ ...cfg, GROQ_API_KEY: "" }, send), "Go India!"),
    ).rejects.toMatchObject({ status: 503 });
    expect(send).toHaveBeenCalledTimes(1);
  },
);
it("never forwards likely credentials or emails", async () => {
  const send = vi.fn<typeof fetch>();
  for (const text of [
    "fan@example.org",
    "Bearer eyJ_mysecret",
    "password: cricket",
  ]) {
    await expect(moderate(new RouterAI(cfg, send), text)).rejects.toMatchObject(
      { status: 503 },
    );
  }
  expect(send).not.toHaveBeenCalled();
});
it("accepts a definitive rejection without retrying another provider", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(flash({ allowed: false, category: "threat" }));
  await expect(
    moderate(
      new RouterAI({ ...cfg, AI_MODERATION_ORDER: ["gemini", "groq"] }, send),
      "Example text",
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(send).toHaveBeenCalledTimes(1);
});
it("does not retry a malformed moderation decision with a second provider", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(flash({ allowed: true, category: "harassment" }))
    .mockResolvedValueOnce(chat({ category: "safe" }));
  await expect(
    moderate(
      new RouterAI({ ...cfg, AI_MODERATION_ORDER: ["gemini", "groq"] }, send),
      "Friendly rivalry",
    ),
  ).rejects.toMatchObject({ status: 503 });
  expect(send).toHaveBeenCalledTimes(1);
});
it("avoids reusing a blocked model while an independent model can answer", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "10" } }),
    )
    .mockResolvedValueOnce(chat(ok));
  const ai = new RouterAI({ ...cfg, AI_PROVIDER_ORDER: ["groq"] }, send);
  await expect(ai.run("commentary", "Select", {}, intent)).rejects.toThrow();
  expect(ai.available("commentary")).toBe(false);
  expect(await classify(ai)).toEqual(ok);
});
