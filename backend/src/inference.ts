import type { ProviderName } from "./config.js";
import type { Task } from "./ai.js";
import { safeguard } from "./quota.js";

// All endpoints are fixed. Credentials are header-only and redirects are refused.
export function requestFor(
  provider: ProviderName,
  model: string,
  key: string,
  task: Task,
  instructions: string,
  input: unknown,
  json: object,
  cap: number,
) {
  const content = JSON.stringify(input);
  if (provider === "gemini") {
    return {
      url:
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        model +
        ":generateContent",
      headers: new Headers({
        "Content-Type": "application/json",
        "x-goog-api-key": key,
      }),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text: content }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: json,
          maxOutputTokens: cap,
          thinkingConfig: { thinkingLevel: "minimal" },
        },
      }),
    };
  }
  const router = provider === "openrouter";
  // Pinned free models can lack native schema support. Constrain them in
  // the prompt and apply the same strict response validators on return.
  const portable = router && model !== "openrouter/free";
  return {
    url: router
      ? "https://openrouter.ai/api/v1/chat/completions"
      : "https://api.groq.com/openai/v1/chat/completions",
    headers: new Headers({
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
    }),
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            instructions +
            (portable
              ? " Return only JSON matching " + JSON.stringify(json)
              : ""),
        },
        { role: "user", content },
      ],
      response_format: portable
        ? undefined
        : {
            type: "json_schema",
            json_schema: {
              name: task,
              strict: model !== safeguard,
              schema: json,
            },
          },
      ...(router
        ? {
            reasoning: { enabled: false },
            provider: {
              allow_fallbacks: false,
              require_parameters: !portable,
              max_price: { prompt: 0, completion: 0, request: 0 },
            },
            max_tokens: cap,
          }
        : {
            max_completion_tokens: cap,
            ...(model.startsWith("openai/gpt-oss-")
              ? { reasoning_effort: "low" }
              : {}),
          }),
    }),
  };
}
