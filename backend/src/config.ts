import "dotenv/config";
import { z } from "zod";

const origin = z
  .url({ protocol: /^https?$/ })
  .refine((value) => new URL(value).origin === value);
const model = z.string().regex(/^openai\/gpt-oss-(?:20b|120b)$/);
const provider = z.enum(["groq", "gemini", "openrouter"]);
export type ProviderName = z.infer<typeof provider>;
const order = z
  .string()
  .transform((s) => s.split(",").map((p) => p.trim()))
  .pipe(
    z
      .array(provider)
      .min(1)
      .max(3)
      .refine((a) => new Set(a).size === a.length),
  );
const flash = z.preprocess(
  (v) => (v === "" ? undefined : v),
  z.literal("gemini-3.1-flash-lite").default("gemini-3.1-flash-lite"),
);
const schema = z.object({
  NODE_ENV: z
    .enum(["production", "development", "test"])
    .default("development"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(3).default(0),
  AI_FREE_ONLY: z.literal("true").default("true"),
  AI_PROVIDER_ORDER: order.prefault("groq,gemini,openrouter"),
  AI_COMMENTARY_ORDER: order.optional(),
  AI_ASK_ORDER: order.optional(),
  AI_SUMMARY_ORDER: order.optional(),
  AI_MODERATION_ORDER: order.optional(),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_COMMENTARY_MODEL: flash,
  GEMINI_ASK_MODEL: flash,
  GEMINI_SUMMARY_MODEL: flash,
  GEMINI_MODERATION_MODEL: flash,
  OPENROUTER_API_KEY: z.string().trim().optional(),
  OPENROUTER_MODEL: z
    .string()
    .regex(/^(?:openrouter\/free|[\w~-]+\/[\w.-]+:free)$/)
    .default("openrouter/free"),
  VAPID_PUBLIC_KEY: z.string().trim().optional(),
  VAPID_PRIVATE_KEY: z.string().trim().optional(),
  VAPID_SUBJECT: z.string().trim().optional(),
  AI_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  AI_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(8000),
  AI_MAX_CONCURRENCY: z.coerce.number().int().min(2).max(16).default(2),
  GROQ_API_KEY: z.string().trim().optional(),
  GROQ_COMMENTARY_MODEL: model.default("openai/gpt-oss-20b"),
  GROQ_MODERATION_MODEL: model
    .or(z.literal("openai/gpt-oss-safeguard-20b"))
    .default("openai/gpt-oss-safeguard-20b"),
  GROQ_ASK_MODEL: model.default("openai/gpt-oss-120b"),
  GROQ_SUMMARY_MODEL: model.default("openai/gpt-oss-120b"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  JWT_SECRET: z.string().trim().min(32),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  SIMULATOR_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(50)
    .max(2500)
    .default(2000),
  CORS_ORIGINS: z
    .string()
    .transform((s) => s.split(",").map((item) => item.trim()))
    .pipe(z.array(origin).min(1)),
});
export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const result = schema.safeParse(env);
  if (!result.success)
    throw new Error(
      "Invalid configuration for " +
        result.error.issues.map((i) => i.path[0]).join(", "),
    );
  const cfg = result.data;
  if (cfg.NODE_ENV === "production") {
    const db = new URL(cfg.DATABASE_URL),
      cache = new URL(cfg.REDIS_URL);
    if (
      cfg.JWT_SECRET.length < 43 ||
      new Set(cfg.JWT_SECRET).size < 12 ||
      [
        db.password,
        cache.password,
        cfg.GROQ_API_KEY,
        cfg.GEMINI_API_KEY,
        cfg.OPENROUTER_API_KEY,
        cfg.VAPID_PRIVATE_KEY,
      ].includes(cfg.JWT_SECRET)
    )
      throw Error("Supply an independent random production JWT_SECRET");
    if (
      cfg.CORS_ORIGINS.some(
        (value) => !value.startsWith("https://") || value.includes("*"),
      )
    )
      throw Error("Use explicit HTTPS origins in production");
    // Cleartext protocols are restricted to the private Compose services.
    if (
      (cache.protocol !== "rediss:" && cache.hostname !== "redis") ||
      !cache.password
    )
      throw Error("Use authenticated Redis with TLS outside Compose");
    if (
      !db.password ||
      (db.hostname !== "postgres" &&
        db.searchParams.get("sslmode") !== "verify-full")
    )
      throw Error(
        "Use authenticated PostgreSQL with sslmode=verify-full outside Compose",
      );
  }
  return cfg;
}
