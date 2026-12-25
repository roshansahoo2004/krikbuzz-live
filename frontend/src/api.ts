import { endPreview } from "./guest";
const base = import.meta.env.VITE_API_URL || "";
const key = "krikbuzz.session";
export type Session = {
  token: string;
  user: { id: string; name: string; role: "FAN" | "ADMIN" };
};
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter = 0,
  ) {
    super(message);
  }
}
export function expiry(token: string) {
  const part = token.split(".")[1]!;
  const exp = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))).exp;
  if (!Number.isSafeInteger(exp)) throw Error("Invalid session");
  return exp * 1000;
}

function restoreSession(): Session | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (
      typeof saved?.user?.id === "string" &&
      typeof saved.user.name === "string" &&
      typeof saved.token === "string" &&
      expiry(saved.token) > Date.now()
    )
      return saved;
  } catch {
    if (!raw) return null;
  }
  endPreview();
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage may be unavailable. */
  }
  return null;
}
let current = restoreSession();
const listeners = new Set<() => void>();
export const session = () => current;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function saveSession(value: Session | null) {
  if (current && !value) {
    endPreview();
    void detach(current).catch(() => {
      /* Offline logout still clears the account. */
    });
  }
  current = value;
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    /* Fall back to memory until this page closes. */
  }
  for (const notify of listeners) notify();
}
async function detach(auth: Session) {
  if (!navigator.serviceWorker) return;
  const worker = await navigator.serviceWorker.getRegistration();
  const sub = await worker?.pushManager?.getSubscription();
  if (!sub) return;
  // Unsubscribe locally even if the token expired or the network is down.
  await Promise.allSettled([
    sub.unsubscribe(),
    api("push/subscribe", {
      method: "DELETE",
      auth,
      body: { endpoint: sub.endpoint },
    }),
  ]);
}
export async function api<T>(
  path: string,
  options: {
    body?: unknown;
    method?: "PATCH" | "DELETE";
    auth?: Session | null;
    cycle?: number;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const { auth, body, cycle, signal } = options;
  const timeout = AbortSignal.timeout(
    path.endsWith("/chat") || path.endsWith("/ask") ? 32000 : 8000,
  );
  const response = await fetch(base + "/api/" + path, {
    method: options.method ?? (body ? "POST" : "GET"),
    redirect: "error",
    cache: "no-store",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(auth ? { Authorization: "Bearer " + auth.token } : {}),
      ...(cycle ? { "X-Match-Cycle": String(cycle) } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 401 && auth && current === auth) saveSession(null);
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(
      response.status,
      data?.error || "Request failed",
      Number(response.headers?.get("Retry-After") || 0),
    );
  if (!data) throw new ApiError(502, "Unexpected response");
  return data;
}
export type Field = "name" | "email" | "password" | "confirm";
export function fieldErrors(
  email: string,
  password: string,
  name?: string,
  confirm?: string,
) {
  const errors: Partial<Record<Field, string>> = {};
  if (name !== undefined && (!name.trim() || name.trim().length > 80))
    errors.name = "Enter your full name (1–80 characters).";
  if (
    email.trim().length > 254 ||
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
  )
    errors.email = "Enter a valid email address.";
  if (
    password.length < 8 ||
    !password.trim() ||
    new TextEncoder().encode(password).length > 72
  )
    errors.password =
      "Use at least 8 characters and at most 72 bytes for your password.";
  if (name !== undefined && confirm !== undefined && confirm !== password)
    errors.confirm = "Passwords do not match.";
  return errors;
}
export function validation(email: string, password: string, name?: string) {
  return Object.values(fieldErrors(email, password, name))[0] ?? "";
}
export async function login(email: string, password: string, name?: string) {
  const error = validation(email, password, name);
  if (error) throw new ApiError(400, error);
  const result = await api<Session>(
    name === undefined ? "auth/login" : "auth/signup",
    {
      body: {
        email: email.trim(),
        password,
        ...(name === undefined ? {} : { name: name.trim() }),
      },
    },
  );
  const { id, name: display, role } = result.user;
  return { token: result.token, user: { id, name: display, role } };
}
