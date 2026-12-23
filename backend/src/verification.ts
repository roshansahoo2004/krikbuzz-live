import { setTimeout as sleep } from "node:timers/promises";
import { Unavailable } from "./ai.js";
import { HttpError } from "./errors.js";

export type Check = { name: string; run: () => Promise<unknown> };
export async function verifyStages(
  checks: Check[],
  wait = async (ms: number) => {
    await sleep(ms);
  },
) {
  const results: {
    name: string;
    ok: boolean;
    value?: unknown;
    reason?: string;
    retryMs?: number;
  }[] = [];
  let remaining = 20000;
  for (const { name, run } of checks) {
    for (let i = 0; i < 2; i++) {
      try {
        const value = await run();
        results.push({ name, ok: true, value });
        break;
      } catch (e) {
        const retryMs =
          e instanceof Unavailable
            ? e.delay
            : e instanceof HttpError
              ? e.retryMs
              : 0;
        const reason =
          e instanceof Unavailable
            ? e.reason
            : e instanceof HttpError
              ? "HTTP " + e.status
              : "validation failed";
        if (
          !i &&
          retryMs > 0 &&
          retryMs + 250 <= remaining &&
          !(e instanceof Unavailable && e.permanent)
        ) {
          remaining -= retryMs + 250;
          await wait(retryMs + 250);
          continue;
        }
        results.push({ name, ok: false, reason, retryMs });
        break;
      }
    }
  }
  return results;
}
