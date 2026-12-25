// Preload only in disposable browser and outage test processes. No external requests.
import process from "node:process";
import { URL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import console from "node:console";
const schema = new URL(process.env.DATABASE_URL).searchParams.get("schema");
if (!/^(browser|outage)_[a-f0-9]{32}$/.test(schema))
  throw Error("Private test schema required");
const localFetch = globalThis.fetch;
const outage = schema.startsWith("outage");
process.env.AI_PROVIDER_ORDER = outage ? "groq,gemini,openrouter" : "groq";
for (const task of ["COMMENTARY", "MODERATION", "ASK", "SUMMARY"])
  process.env["AI_" + task + "_ORDER"] = process.env.AI_PROVIDER_ORDER;
process.env.GEMINI_API_KEY = outage ? "test" : "";
process.env.OPENROUTER_API_KEY = outage ? "test" : "";
process.env.GROQ_API_KEY = "test";
process.env.OPENROUTER_MODEL = "openrouter/free";
// Redis reservations are scoped to this disposable test schema.
process.env.GROQ_MODERATION_MODEL = "openai/gpt-oss-20b";
globalThis.fetch = async (url, opts) => {
  if (
    schema.startsWith("outage") &&
    String(url).startsWith("https://fcm.googleapis.com/")
  ) {
    console.log("Controlled stalled push provider");
    await wait(15000, undefined, { signal: opts.signal });
    throw Error("Controlled push outage");
  }
  if (/^http:\/\/127\.0\.0\.1:410[01]\//.test(String(url)))
    return localFetch(url, opts);
  if (
    outage &&
    String(url).startsWith("https://generativelanguage.googleapis.com/")
  ) {
    console.log("Controlled Gemini 429");
    return new globalThis.Response(null, {
      status: 429,
      headers: { "retry-after": "20" },
    });
  }
  if (outage && String(url).startsWith("https://openrouter.ai/")) {
    console.log("Controlled OpenRouter stall");
    await wait(15000, undefined, { signal: opts.signal });
    throw Error();
  }
  if (url !== "https://api.groq.com/openai/v1/chat/completions")
    throw Error("Unexpected test URL");
  const body = JSON.parse(opts.body);
  const { name, schema: json } = body.response_format.json_schema;
  if (schema.startsWith("outage")) {
    console.log("Controlled Groq outage", name);
    return new globalThis.Response(null, { status: 503 });
  }
  await wait(300);
  const p = json.properties;
  let output;
  if (name === "commentary")
    output = Object.fromEntries(
      Object.entries(p).map(([key, value]) => [key, value.enum[0]]),
    );
  if (name === "summary")
    output = { opening: p.opening.enum[0], second: "batting", third: "over" };
  if (name === "ask") output = { intent: "unknown" };
  if (name === "moderation") {
    const { text } = JSON.parse(body.messages[1].content);
    if (text === "timeout test")
      return new globalThis.Response(null, { status: 400 });
    output =
      text === "personal insult"
        ? { allowed: false, category: "harassment" }
        : { allowed: true, category: "safe" };
  }
  return globalThis.Response.json({
    choices: [{ message: { content: JSON.stringify(output) } }],
  });
};
