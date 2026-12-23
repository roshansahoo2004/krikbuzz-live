import { afterEach, it, expect, vi } from "vitest";
import { api, expiry, login, saveSession, session, validation } from "./api";
import { targetKey, pickBody, resultText } from "./Competition";

const account = {
  token: "test-session",
  user: { id: "fan", name: "Asha", role: "FAN" as const },
};
const windowInfo = {
  cycle: 1,
  innings: 1,
  over: 2,
  battingTeam: "IND",
  open: true,
  prediction: null,
};
const row = {
  cycle: 1,
  innings: 1,
  over: 2,
  bucket: "0-5" as const,
  status: "PENDING" as const,
  points: 0,
  actualRuns: null,
  actualBucket: null,
};
afterEach(() => {
  saveSession(null);
  vi.unstubAllGlobals();
});
it("validates credentials and display name before sending", () => {
  expect(validation("bad", "password")).toBeTruthy();
  expect(validation("a@example.com", "pass")).toBeTruthy();
  expect(validation("a@example.com", "🔥".repeat(19))).toBeTruthy();
  expect(validation("a@example.com", "password", "   ")).toBeTruthy();
  expect(validation("a@example.com", "password", "Asha")).toBe("");
});
it.each([401, 409])(
  "shows auth errors %i without signing in",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Rejected" }, { status })),
    );
    await expect(
      login("a@example.com", "password", status === 409 ? "Asha" : undefined),
    ).rejects.toMatchObject({ status });
    expect(session()).toBeNull();
  },
);
it("posts only allowed signup fields, stores a minimal profile and clears it on logout", async () => {
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
    async () =>
      Response.json({
        ...account,
        user: { ...account.user, email: "private" },
      }),
  );
  vi.stubGlobal("fetch", fetch);
  saveSession(await login("a@example.com", "password", "Asha"));
  expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({
    email: "a@example.com",
    password: "password",
    name: "Asha",
  });
  expect(session()).toEqual(account);
  saveSession(null);
  expect(session()).toBeNull();
});
it("expires an active session on 401 and parses JWT expiry", async () => {
  expect(expiry("x." + btoa(JSON.stringify({ exp: 123 })) + ".x")).toBe(123000);
  vi.stubGlobal("fetch", async () =>
    Response.json({ error: "Expired" }, { status: 401 }),
  );
  saveSession(account);
  await expect(
    api("matches/demo/predictions/me", { auth: account }),
  ).rejects.toMatchObject({ status: 401 });
  expect(session()).toBeNull();
});
it("submits the selected range with a cycle precondition and surfaces a stale response", async () => {
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
    async () => Response.json({ error: "Window changed" }, { status: 409 }),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(
    api("matches/demo/predictions", {
      auth: account,
      cycle: 1,
      body: pickBody(windowInfo, "6-10"),
    }),
  ).rejects.toMatchObject({ status: 409 });
  const options = fetch.mock.calls[0]![1];
  expect(options.headers).toMatchObject({
    "X-Match-Cycle": "1",
    Authorization: "Bearer test-session",
  });
  expect(JSON.parse(String(options.body))).toEqual({
    innings: 1,
    over: 2,
    bucket: "6-10",
  });
  expect(targetKey(windowInfo)).not.toEqual(
    targetKey({ ...windowInfo, cycle: 2 }),
  );
});
it("blocks duplicate or locked picks", () => {
  expect(() => pickBody({ ...windowInfo, open: false }, "0-5")).toThrow();
  expect(() => pickBody({ ...windowInfo, prediction: row }, "0-5")).toThrow();
});
it("distinguishes pending, void and zero-point results", () => {
  expect(resultText(row)).toContain("Pending");
  expect(resultText({ ...row, status: "VOID" })).toContain("Void");
  expect(
    resultText({
      ...row,
      status: "SETTLED",
      actualRuns: 13,
      actualBucket: "11+",
    }),
  ).toBe("13 runs (11+) · +0 pts");
});
