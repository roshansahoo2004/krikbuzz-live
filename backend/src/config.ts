import "dotenv/config";
import { z } from "zod";

const origin = z
  .url({ protocol: /^https?$/ })
  .refine((value) => new URL(value).origin === value);
const schema = z.object({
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
