import { useEffect, useState } from "react";

export const previewMs = 120_000;
export const previewKey = "krikbuzz.preview.startedAt";
const endedKey = "krikbuzz.preview.ended";
export type Gate = "expired" | "reauth" | null;

// Storage can be unavailable in private browsing. Retain the deadline at least
// across React remounts in the same document in that case.
let fallbackStart: number | undefined;
let ended = false;
export function endPreview() {
  ended = true;
  try {
    localStorage.setItem(endedKey, "1");
  } catch {
    /* Memory fallback. */
  }
}
export function needsLogin() {
  try {
    return ended || localStorage.getItem(endedKey) === "1";
  } catch {
    return ended;
  }
}

function startTime(now: number, earliest?: number) {
  try {
    const stored = Number(localStorage.getItem(previewKey));
    const valid = Number.isSafeInteger(stored) && stored > 0 && stored <= now;
    // If two tabs raced to initialize, keep the earlier timestamp.
    const start = Math.min(earliest ?? now, valid ? stored : now);
    if (stored !== start) localStorage.setItem(previewKey, String(start));
    return start;
  } catch {
    fallbackStart ??= earliest ?? now;
    return fallbackStart;
  }
}

export function watchPreview(change: (reason: Gate) => void) {
  let timer: number | undefined;
  let start: number | undefined;
  function check() {
    window.clearTimeout(timer);
    if (needsLogin()) {
      change("reauth");
      return;
    }
    const now = Date.now();
    start = startTime(now, start);
    const remaining = start + previewMs - now;
    if (remaining <= 0) {
      change("expired");
      return;
    }
    change(null);
    timer = window.setTimeout(check, remaining);
  }
  function storage(event: StorageEvent) {
    if (
      event.key === previewKey ||
      event.key === endedKey ||
      event.key === null
    )
      check();
  }
  function visible() {
    if (document.visibilityState === "visible") check();
  }
  window.addEventListener("storage", storage);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", visible);
  check();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("storage", storage);
    window.removeEventListener("pageshow", check);
    document.removeEventListener("visibilitychange", visible);
  };
}

export function useGuestAccess(authenticated: boolean, loaded: boolean) {
  const [reason, setReason] = useState<Gate>(null);
  useEffect(() => {
    if (authenticated || !loaded) return;
    return watchPreview(setReason);
  }, [authenticated, loaded]);
  if (authenticated) return null;
  return needsLogin() ? "reauth" : reason;
}
