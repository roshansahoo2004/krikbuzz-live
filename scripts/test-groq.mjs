// Preload only in disposable browser and outage test processes. No external requests.
import process from "node:process";
import { URL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import console from "node:console";
const schema = new URL(process.env.DATABASE_URL).searchParams.get("schema");
if (!/^(browser|outage)_[a-f0-9]{32}$/.test(schema))
  throw Error("Private test schema required");
const original = globalThis.fetch;
// Isolate the mock's model budgets from the developer's real Groq account.
for (const task of ["COMMENTARY", "MODERATION", "ASK", "SUMMARY"])
  process.env["GROQ_" + task + "_MODEL"] = "test-" + schema + "-" + task;
globalThis.fetch = async (url, opts) => {
  if (
    schema.startsWith("outage") &&
    String(url).startsWith("https://fcm.googleapis.com/")
  ) {
    console.log("Controlled stalled push provider");
    await wait(15000, undefined, { signal: opts.signal });
    throw Error("Controlled push outage");
  }
  if (url !== "https://api.groq.com/openai/v1/chat/completions")
    return original(url, opts);
  const body = JSON.parse(opts.body);
  const { name, schema: json } = body.response_format.json_schema;
  if (schema.startsWith("outage")) {
    console.log("Controlled stalled provider", name);
    await wait(15000, undefined, { signal: opts.signal });
    throw Error();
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
