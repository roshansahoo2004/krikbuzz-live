import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fieldErrors, ApiError } from "./api";
import { authMessage } from "./Auth";
import type { Gate } from "./guest";

const storage = new Map<string, string>();
let globals: EventTarget;
let page: EventTarget & { visibilityState: string };
const stops: Array<() => void> = [];
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T10:00:00Z"));
  storage.clear();
  globals = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", globals);
  vi.stubGlobal("document", page);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function open() {
  const guest = await import("./guest");
  let gate: Gate = null;
  const stop = guest.watchPreview((reason) => {
    gate = reason;
  });
  stops.push(stop);
  return { stop, gate: () => gate, start: () => storage.get(guest.previewKey) };
}
it("allows exactly 120 seconds without displaying an initial prompt", async () => {
  const tab = await open();
  expect(tab.gate()).toBeNull();
  vi.advanceTimersByTime(119999);
  expect(tab.gate()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(tab.gate()).toBe("expired");
});
it("uses the remaining deadline after a reload and stays locked after expiry", async () => {
  const tab = await open();
  vi.advanceTimersByTime(90000);
  tab.stop();
  vi.resetModules();
  const reload = await open();
  expect(reload.start()).toBe(tab.start());
  vi.advanceTimersByTime(30000);
  expect(reload.gate()).toBe("expired");
  expect((await open()).gate()).toBe("expired");
});
it("shares the earliest start between tabs even when concurrent initialization races", async () => {
  const { previewKey } = await import("./guest");
  const a = await open();
  const start = a.start();
  vi.advanceTimersByTime(5000);
  const b = await open();
  expect(b.start()).toBe(start);
  storage.set(previewKey, String(Date.now()));
  globals.dispatchEvent(
    Object.assign(new Event("storage"), { key: previewKey }),
  );
  expect(b.start()).toBe(start);
  vi.advanceTimersByTime(115000);
  expect([a.gate(), b.gate()]).toEqual(["expired", "expired"]);
});
it("rechecks the wall clock after background throttling and back-forward restoration", async () => {
  const tab = await open();
  page.visibilityState = "hidden";
  vi.setSystemTime(Date.now() + 125000);
  page.dispatchEvent(new Event("visibilitychange"));
  expect(tab.gate()).toBeNull();
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  expect(tab.gate()).toBe("expired");
  globals.dispatchEvent(new Event("pageshow"));
  expect(tab.gate()).toBe("expired");
});
it("cancels the alarm and detaches storage and visibility listeners", async () => {
  const tab = await open();
  tab.stop();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(121000);
  globals.dispatchEvent(new Event("storage"));
  page.dispatchEvent(new Event("visibilitychange"));
  globals.dispatchEvent(new Event("pageshow"));
  expect(tab.gate()).toBeNull();
});
it("handles blocked storage in memory", async () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw Error("denied");
    },
  });
  const tab = await open();
  vi.advanceTimersByTime(120000);
  expect(tab.gate()).toBe("expired");
});
it("logout ends even a fresh preview and other tabs react to storage changes", async () => {
  const tab = await open();
  const { saveSession } = await import("./api");
  saveSession({
    token: "example",
    user: { id: "a", role: "FAN", name: "Fan" },
  });
  saveSession(null);
  vi.resetModules();
  globals.dispatchEvent(
    Object.assign(new Event("storage"), { key: "krikbuzz.preview.ended" }),
  );
  expect(tab.gate()).toBe("reauth");
  expect((await open()).gate()).toBe("reauth");
});
it.each(["broken", "x." + btoa(JSON.stringify({ exp: 1 })) + ".x"])(
  "requires login on invalid or expired stored credentials %#",
  async (token) => {
    const removeItem = vi.fn();
    vi.stubGlobal("sessionStorage", {
      getItem: () => JSON.stringify({ token, user: { id: "a", name: "Fan" } }),
      removeItem,
    });
    const { session } = await import("./api");
    expect(session()).toBeNull();
    expect(removeItem).toHaveBeenCalledWith("krikbuzz.session");
    expect((await open()).gate()).toBe("reauth");
  },
);
it("distinguishes generic login errors from server, rate limit and network failures", () => {
  expect(authMessage(new ApiError(401, "private detail"), "login")).toBe(
    "Unable to log in. Check your email and password.",
  );
  expect(authMessage(new ApiError(429, "Failure"), "login")).toContain(
    "Too many",
  );
  expect(authMessage(new ApiError(503, "Failure"), "login")).toContain(
    "temporarily unavailable",
  );
  expect(authMessage(new TypeError(), "login")).toContain("connection");
});
it("provides field-specific signup feedback including password confirmation", () => {
  expect(fieldErrors("bad", "short", " ", "different")).toMatchObject({
    email: expect.any(String),
    name: expect.any(String),
    password: expect.any(String),
    confirm: "Passwords do not match.",
  });
  expect(
    fieldErrors("fan@example.org", "a password", "Fan", "a password"),
  ).toEqual({});
});
