import "dotenv/config";
import { z } from "zod";

const origin = z
  .url({ protocol: /^https?$/ })
  .refine((value) => new URL(value).origin === value);
const model = z
  .string()
  .trim()
  .regex(/^[\w./-]+$/);
const schema = z.object({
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
  GROQ_MODERATION_MODEL: model.default("openai/gpt-oss-safeguard-20b"),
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
  return result.data;
}
