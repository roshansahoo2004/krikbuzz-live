import { it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Groq } from "../src/ai.js";
import { moderate, obviousAbuse } from "../src/community.js";
import { readConfig } from "../src/config.js";
import { summarize } from "../src/jobs.js";
it.each([
  "Terrible bowling and unlucky fielding",
  "Great hitting and outstanding control",
  "What a skill you have",
  "India are losing badly!",
])("leaves ordinary banter for moderation %#", (text) =>
  expect(obviousAbuse(text)).toBe(false),
);
const config = {
  ...readConfig(),
  GROQ_MODERATION_MODEL: "openai/gpt-oss-20b",
  AI_ENABLED: true,
  GROQ_API_KEY: randomUUID(),
  AI_TIMEOUT_MS: 1200,
};
function good() {
  return Response.json(
    {
      choices: [
        {
          message: {
            content: JSON.stringify({ allowed: true, category: "safe" }),
          },
        },
      ],
    },
    { headers: { "x-ratelimit-limit-requests": "100" } },
  );
}
it("issues a strict model request containing only the submitted message as user data", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(good());
  const ai = new Groq(config, send);
  await moderate(ai, "Close game!");
  const body = JSON.parse(String(send.mock.calls[0]![1]!.body));
  expect(body.messages[1].content).toBe(
    JSON.stringify({ text: "Close game!" }),
  );
  expect(body.response_format.json_schema.strict).toBe(true);
  expect(
    ai.health().limits[config.GROQ_MODERATION_MODEL]?.["limit-requests"],
  ).toBe("100");
  expect(JSON.stringify(ai.health())).not.toContain(config.GROQ_API_KEY);
});
it("pauses background claims on low quota without blocking moderation", async () => {
  const response = good();
  response.headers.set("x-ratelimit-remaining-requests", "4");
  const ai = new Groq(
    { ...config, GROQ_COMMENTARY_MODEL: config.GROQ_MODERATION_MODEL },
    async () => response,
  );
  await moderate(ai, "Hello");
  expect(ai.available("commentary")).toBe(false);
  expect(ai.available("moderation")).toBe(true);
});
it.each([400, 401, 403, 429])(
  "does not retry a permanent rejection or busy model %i",
  async (status) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(null, { status, headers: { "retry-after": "20" } }),
      );
    const ai = new Groq(config, send);
    await expect(moderate(ai, "Hello")).rejects.toMatchObject({ status: 503 });
    await expect(moderate(ai, "Welcome")).rejects.toMatchObject({
      status: 503,
    });
    expect(send).toHaveBeenCalledTimes(1);
    if (status === 429)
      expect(
        ai.health().circuits[config.GROQ_MODERATION_MODEL]?.until,
      ).toBeGreaterThan(Date.now() + 18000);
  },
);
it("retries a transient failure and fails closed when disabled", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(good());
  await moderate(new Groq(config, send), "Great!");
  await expect(
    moderate(new Groq({ ...config, AI_ENABLED: false }, send), "Test"),
  ).rejects.toMatchObject({ status: 503 });
  expect(send).toHaveBeenCalledTimes(2);
});
it("limits concurrent requests and aborts a stalled response", async () => {
  const send = vi.fn<typeof fetch>(
    (_, opts) =>
      new Promise((_, reject) =>
        opts?.signal?.addEventListener("abort", () => reject(Error())),
      ),
  );
  const ai = new Groq(
    { ...config, AI_TIMEOUT_MS: 120, AI_MAX_CONCURRENCY: 2 },
    send,
  );
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => moderate(ai, "Catch!")),
  );
  expect(results.every((r) => r.status === "rejected")).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
  expect(ai.health().active).toBe(0);
});
it.each([
  { opening: "999", second: "over", third: "batting" },
  { opening: "score", second: "over", third: "over" },
])("rejects hallucinated or repeated highlights %#", async (plan) => {
  await expect(
    summarize(
      { enabled: true, run: async () => plan },
      { score: "score", batting: "batting", bowling: "bowling", over: "over" },
    ),
  ).rejects.toThrow();
});
