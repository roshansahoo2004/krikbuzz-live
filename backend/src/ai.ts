import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { readConfig } from "./config.js";
import {
  Quota,
  ceilings,
  readLimits,
  retryDelay,
  safeguard,
  type Limits,
} from "./quota.js";

export type Task = "commentary" | "summary" | "moderation" | "ask";
export const category = z.enum([
  "safe",
  "harassment",
  "hate",
  "threat",
  "explicit",
  "injection",
]);
const safety = z.strictObject({ category });
export interface Provider {
  enabled: boolean;
  health?(): unknown;
  metrics?(): Promise<unknown>;
  available?(task: Task): boolean;
  ready?(task: Task): Promise<boolean>;
  run(
    task: Task,
    instructions: string,
    input: unknown,
    schema: z.ZodType,
  ): Promise<unknown>;
}
export class Unavailable extends Error {
  constructor(
    readonly delay = 0,
    readonly permanent = false,
    readonly reason = "unavailable",
  ) {
    super("AI unavailable");
  }
}
const background = (task: Task) => task === "commentary" || task === "summary";
const completion = { commentary: 512, summary: 320, moderation: 256, ask: 256 };
type Observation = {
  model: string;
  task: Task;
  status: number;
  reason: string;
  dimension?: string;
  code?: string;
  limit?: Limits;
  prompt: number;
  output: number;
  total: number;
  elapsedMs: number;
  retryMs: number;
};
type Options = { quota?: Quota; verify?: boolean; maxRequests?: number };

function dimension(message: unknown) {
  if (typeof message !== "string") return "unknown";
  const m = /\b(rpm|rpd|tpm|tpd)\b/i.exec(message);
  return m?.[1]?.toLowerCase() ?? "unknown";
}
// Only allowlisted fields leave this adapter. Error bodies may contain user text,
// organization identifiers or headers, and must never be logged.
function diagnose(event: Observation) {
  console.warn("Groq", JSON.stringify(event));
}

export class Groq implements Provider {
  readonly enabled: boolean;
  private models;
  private active = 0;
  private gates = new Map<string, { until: number; failures: number }>();
  private backgroundUntil = new Map<string, number>();
  private counters = {
    requests: 0,
    errors: 0,
    successes: 0,
    totalMs: 0,
    promptTokens: 0,
    completionTokens: 0,
  };
  private limits: Record<string, Record<string, string | null>> = {};
  private recent: Record<string, Observation> = {};
  constructor(
    private config: ReturnType<typeof readConfig>,
    private send = fetch,
    private options: Options = {},
  ) {
    this.enabled = !!config.GROQ_API_KEY && config.AI_ENABLED;
    this.models = {
      commentary: config.GROQ_COMMENTARY_MODEL,
      summary: config.GROQ_SUMMARY_MODEL,
      ask: config.GROQ_ASK_MODEL,
      moderation: config.GROQ_MODERATION_MODEL,
    };
  }
  available(task: Task) {
    const model = this.models[task];
    if (background(task) && (this.backgroundUntil.get(model) ?? 0) > Date.now())
      return false;
    return this.enabled && (this.gates.get(model)?.until ?? 0) <= Date.now();
  }
  async ready(task: Task) {
    if (!this.available(task)) return false;
    const quota = this.options.quota;
    if (!quota) return true;
    try {
      return (
        (
          await quota.admission(
            this.models[task],
            background(task),
            completion[task] + 250,
          )
        ).delay === 0
      );
    } catch {
      return false;
    }
  }
  health() {
    return {
      enabled: this.enabled,
      active: this.active,
      ...this.counters,
      limits: this.limits,
      circuits: Object.fromEntries(this.gates),
      backgroundUntil: Object.fromEntries(this.backgroundUntil),
      recent: this.recent,
    };
  }
  async metrics() {
    const models = [...new Set(Object.values(this.models))];
    const usage = await Promise.all(
      models.map(async (model) => [
        model,
        {
          ceilings: ceilings(model),
          rolling: await this.options.quota
            ?.admission(model, false, 0)
            .catch(() => null),
          provider: await this.options.quota?.observed(model).catch(() => null),
        },
      ]),
    );
    return { ...this.health(), usage: Object.fromEntries(usage) };
  }
  async run(
    task: Task,
    instructions: string,
    input: unknown,
    schema: z.ZodType,
  ) {
    const model = this.models[task];
    const work = background(task) && !this.options.verify;
    if (!this.enabled) throw new Unavailable(0, false, "disabled");
    if (this.active >= this.config.AI_MAX_CONCURRENCY - Number(work))
      throw new Unavailable(1000, false, "busy");
    const gate = this.gates.get(model) ?? { until: 0, failures: 0 };
    this.gates.set(model, gate);
    const until = Math.max(
      gate.until,
      work ? (this.backgroundUntil.get(model) ?? 0) : 0,
    );
    if (until > Date.now())
      throw new Unavailable(until - Date.now(), false, "cooldown");
    this.active++;
    const start = Date.now();
    const signal = AbortSignal.timeout(this.config.AI_TIMEOUT_MS);
    try {
      const dedicated = task === "moderation" && model === safeguard;
      const json = z.toJSONSchema(dedicated ? safety : schema, {
        target: "draft-7",
      });
      delete json.$schema;
      const body = JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content:
              instructions +
              (dedicated
                ? ' Respond with JSON {"category":"safe"} or one violation category.'
                : ""),
          },
          { role: "user", content: JSON.stringify(input) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: task,
            strict: model !== safeguard,
            schema: json,
          },
        },
        ...(model.startsWith("openai/gpt-oss-")
          ? { reasoning_effort: "low" }
          : {}),
        max_completion_tokens: completion[task],
      });
      const estimate =
        Math.ceil(Buffer.byteLength(body) / 2.5) + completion[task];
      const quota = this.options.quota;
      for (let i = 0; i < 3; i++) {
        if (this.counters.requests >= (this.options.maxRequests ?? Infinity))
          throw new Unavailable(0, false, "budget");
        const id = randomUUID();
        if (quota) {
          const permit = await quota
            .admission(
              model,
              work,
              estimate,
              id,
              task === "summary" ? 30000 : 12000,
            )
            .catch(() => {
              throw new Unavailable(2000, false, "redis");
            });
          if (permit.delay) {
            if (work)
              this.backgroundUntil.set(model, Date.now() + permit.delay);
            throw new Unavailable(permit.delay, false, "shared quota");
          }
        }
        const event: Observation = {
          model,
          task,
          status: 0,
          reason: "network",
          prompt: 0,
          output: 0,
          total: 0,
          elapsedMs: 0,
          retryMs: 0,
        };
        const began = Date.now();
        let hold = 0;
        let failure: Unavailable | undefined;
        try {
          this.counters.requests++;
          const response = await this.send(
            "https://api.groq.com/openai/v1/chat/completions",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + this.config.GROQ_API_KEY,
              },
              redirect: "error",
              body,
              signal,
            },
          );
          event.status = response.status;
          this.limits[model] = Object.fromEntries(
            [
              "limit-requests",
              "limit-tokens",
              "remaining-requests",
              "remaining-tokens",
              "reset-requests",
              "reset-tokens",
            ].map((k) => [k, response.headers.get("x-ratelimit-" + k)]),
          );
          const l = (event.limit = readLimits(response.headers));
          if (l.remainingRequests !== null && l.remainingRequests <= 10)
            hold = Math.max(
              1000,
              (l.requestResetAt ?? Date.now() + 900000) - Date.now(),
            );
          if (
            l.remainingTokens !== null &&
            l.remainingTokens < Math.max(1000, estimate + 1000)
          )
            hold = Math.max(
              hold,
              1000,
              (l.tokenResetAt ?? Date.now() + 60000) - Date.now(),
            );
          if (hold)
            this.backgroundUntil.set(
              model,
              Math.max(this.backgroundUntil.get(model) ?? 0, Date.now() + hold),
            );
          const data = await response.json().catch(() => null);
          if (!response.ok) {
            event.dimension = dimension(data?.error?.message);
            const code = data?.error?.code;
            if (
              [
                "rate_limit_exceeded",
                "json_validate_failed",
                "invalid_request_error",
                "model_not_found",
                "context_length_exceeded",
                "invalid_api_key",
                "tool_use_failed",
                "model_decommissioned",
              ].includes(code)
            )
              event.code = code;
            if (response.status === 429 || code === "rate_limit_exceeded")
              throw new Unavailable(
                retryDelay(l, event.dimension),
                false,
                "quota",
              );
            if (code === "json_validate_failed")
              throw new Unavailable(1000, false, "invalid schema");
            if (response.status < 500 && response.status !== 408)
              throw new Unavailable(900000, true, "provider rejected request");
            if (l.retryAfterMs !== null)
              throw new Unavailable(
                Math.max(l.retryAfterMs, 1000),
                false,
                "provider busy",
              );
            throw new Unavailable(0, false, "provider transient");
          }
          const usage = data?.usage;
          event.prompt = Number(usage?.prompt_tokens) || 0;
          event.output = Number(usage?.completion_tokens) || 0;
          event.total =
            Number(usage?.total_tokens) || event.prompt + event.output;
          this.counters.promptTokens += event.prompt;
          this.counters.completionTokens += event.output;
          const choice = data?.choices?.[0];
          if (choice?.finish_reason === "length")
            throw new Unavailable(0, false, "truncated output");
          let result: unknown;
          try {
            result = JSON.parse(choice?.message?.content);
          } catch {
            throw new Unavailable(0, false, "invalid JSON");
          }
          if (dedicated) {
            const parsed = safety.safeParse(result);
            if (!parsed.success)
              throw new Unavailable(0, false, "invalid schema");
            result = {
              ...parsed.data,
              allowed: parsed.data.category === "safe",
            };
          }
          // Commentary is validated independently per key so one bad item cannot discard its siblings.
          if (task !== "commentary" && !schema.safeParse(result).success)
            throw new Unavailable(0, false, "invalid schema");
          event.reason = "ok";
          gate.failures = 0;
          this.counters.successes++;
          return result;
        } catch (e) {
          this.counters.errors++;
          failure = signal.aborted
            ? new Unavailable(0, false, "timeout")
            : e instanceof Unavailable
              ? e
              : new Unavailable(0, false, "network");
          event.reason = failure.reason;
          if (failure.delay)
            gate.until = Math.max(gate.until, Date.now() + failure.delay);
          else if (++gate.failures >= 3) gate.until = Date.now() + 30000;
          event.retryMs = Math.max(0, gate.until - Date.now());
        } finally {
          event.elapsedMs = Date.now() - began;
          this.recent[task] = event;
          if (failure) {
            diagnose(event);
            if (quota) await quota.diagnostic(model, event).catch(() => {});
          }
          if (quota)
            await quota
              .record(model, id, event.total, event.retryMs, hold, event.limit)
              .catch(() =>
                console.warn("Groq reservation retained after Redis failure"),
              );
        }
        if (
          failure.delay ||
          failure.permanent ||
          signal.aborted ||
          i === 2 ||
          this.options.verify ||
          gate.until > Date.now() ||
          !["network", "provider transient"].includes(failure.reason)
        )
          throw failure;
        await sleep(180 * 2 ** i + Math.random() * 150, undefined, {
          signal,
        }).catch(() => {});
        if (signal.aborted) throw new Unavailable(0, false, "timeout");
      }
      throw new Unavailable();
    } catch (e) {
      // A classifier can fall back to deterministic data. An opt-in check must
      // still distinguish an admission denial from invalid generated content.
      if (
        this.options.verify &&
        e instanceof Unavailable &&
        ["shared quota", "budget", "redis"].includes(e.reason)
      ) {
        this.recent[task] = {
          model,
          task,
          status: 0,
          reason: e.reason,
          prompt: 0,
          output: 0,
          total: 0,
          elapsedMs: Date.now() - start,
          retryMs: e.delay,
        };
      }
      throw e;
    } finally {
      this.active--;
      this.counters.totalMs += Date.now() - start;
    }
  }
}
