import type { z } from "zod";
import {
  ModelProvider,
  Unavailable,
  type Provider,
  type Task,
  type Options,
} from "./ai.js";
import type { readConfig, ProviderName } from "./config.js";
import { safeguard } from "./quota.js";

// Never forward likely secrets, contact details or private login material.
// Decline the whole input rather than rewriting text for moderation.
export function sensitive(text: string) {
  return /\S+@\S+|\b(?:password|passphrase|bearer|api[_ -]?key|private key|jwt|secret)\b|\b(?:gsk_|AIza|sk-or-|eyJ)[\w.-]+|[\w-]{40,}|(?:\d[\s().+-]*){9}/i.test(
    text.normalize("NFKC"),
  );
}
export class RouterAI implements Provider {
  private providers: Record<ProviderName, ModelProvider>;
  private order;
  private failovers = 0;
  private active = 0;
  readonly enabled: boolean;
  constructor(
    private config: ReturnType<typeof readConfig>,
    send = fetch,
    options: Options = {},
  ) {
    const adapter = (name: ProviderName) =>
      new ModelProvider(config, send, { ...options, routed: true }, name);
    this.providers = {
      groq: adapter("groq"),
      gemini: adapter("gemini"),
      openrouter: adapter("openrouter"),
    };
    const defaults = config.AI_PROVIDER_ORDER;
    this.order = {
      commentary: config.AI_COMMENTARY_ORDER ?? defaults,
      summary: config.AI_SUMMARY_ORDER ?? defaults,
      ask: config.AI_ASK_ORDER ?? defaults,
      moderation: config.AI_MODERATION_ORDER ?? defaults,
    };
    this.enabled = (Object.keys(this.order) as Task[]).some(
      (t) => this.routes(t).length > 0,
    );
  }
  private routes(task: Task) {
    return this.order[task]
      .map((name) => this.providers[name])
      .filter((p) => {
        if (!p.enabled) return false;
        if (task !== "moderation") return true;
        if (p.name === "groq")
          return [
            safeguard,
            "openai/gpt-oss-20b",
            "openai/gpt-oss-120b",
          ].includes(this.config.GROQ_MODERATION_MODEL);
        return (
          p.name === "gemini" &&
          this.config.GEMINI_MODERATION_MODEL === "gemini-3.1-flash-lite"
        );
      });
  }
  available(task: Task) {
    return this.routes(task).some((p) => p.available(task));
  }
  async ready(task: Task) {
    for (const provider of this.routes(task))
      if (await provider.ready(task)) return true;
    return false;
  }
  async metrics() {
    return {
      enabled: this.enabled,
      order: this.order,
      active: this.active,
      successfulFailovers: this.failovers,
      providers: await Promise.all(
        Object.values(this.providers).map((p) => p.metrics()),
      ),
    };
  }
  async run(
    task: Task,
    instructions: string,
    input: unknown,
    schema: z.ZodType,
  ) {
    if (
      (task === "moderation" || task === "ask") &&
      sensitive(JSON.stringify(input))
    )
      throw new Unavailable(0, true, "private input");
    const background = task === "summary" || task === "commentary";
    if (this.active >= this.config.AI_MAX_CONCURRENCY - Number(background))
      throw new Unavailable(1000, false, "busy");
    const deadline = Date.now() + this.config.AI_TIMEOUT_MS;
    const route = this.routes(task);
    this.active++;
    try {
      let last = new Unavailable(30000, false, "no route");
      for (const [i, p] of route.entries()) {
        const left = deadline - Date.now();
        if (left <= 0) throw new Unavailable(0, false, "timeout");
        try {
          const value = await p.run(
            task,
            instructions,
            input,
            schema,
            Math.max(1, Math.floor(left / (route.length - i))),
          );
          if (i > 0) this.failovers++;
          return value;
        } catch (e) {
          if (!(e instanceof Unavailable)) throw e;
          // A safety refusal or ambiguous moderation result cannot be shopped around.
          if (
            e.reason === "safety block" ||
            e.reason === "redis" ||
            (task === "moderation" &&
              [
                "invalid schema",
                "invalid JSON",
                "incomplete response",
                "truncated output",
              ].includes(e.reason))
          )
            throw e;
          last = e;
        }
      }
      throw last;
    } finally {
      this.active--;
    }
  }
}
