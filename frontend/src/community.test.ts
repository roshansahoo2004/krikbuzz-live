import { it, expect } from "vitest";
import { feedback } from "./Community";
import { mergeChat } from "./live";
import { ApiError } from "./api";
const chat = (id: string, cycle = 1) => ({
  id,
  cycle,
  name: "Fan",
  createdAt: "",
  text: "<b>hello</b>",
});
it("merges history and socket updates by exact bigint ID and cycle", () => {
  const big = "9007199254740993";
  expect(
    mergeChat(
      [chat(big), chat("2")],
      [chat("2"), chat("10"), chat("11", 2)],
      1,
    ),
  ).toEqual([chat("2"), chat("10"), chat(big)]);
});
it("bounds live messages", () => {
  expect(
    mergeChat(
      [],
      Array.from({ length: 250 }, (_, i) => chat(String(i))),
      1,
    ).at(0)?.id,
  ).toBe("50");
});
it("shows retry timing and safe moderation errors", () => {
  expect(feedback(new ApiError(429, "", 7))).toContain("7 seconds");
  expect(feedback(new ApiError(422, "Keep it respectful."))).toBe(
    "Keep it respectful.",
  );
  expect(feedback(new ApiError(503, "Unavailable"))).toBe("Unavailable");
  expect(feedback(new ApiError(503, "Unavailable", 13))).toContain(
    "13 seconds",
  );
  expect(feedback(Error("secret"))).not.toContain("secret");
});
