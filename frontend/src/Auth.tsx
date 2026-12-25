import { Icon } from "./Graphics";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ApiError,
  expiry,
  fieldErrors,
  login,
  saveSession,
  session,
  subscribe,
  type Field,
} from "./api";
import type { Gate } from "./guest";

export function Brand() {
  return (
    <div className="brand">
      <img width="41" height="36" alt="" src="/mark.svg" />
      Krikbuzz <em>Live</em>
    </div>
  );
}
export function useSession() {
  const account = useSyncExternalStore(subscribe, session);
  useEffect(() => {
    if (!account) return;
    const deadline = expiry(account.token);
    let timeout: number | undefined;
    function check() {
      window.clearTimeout(timeout);
      if (session() !== account) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) saveSession(null);
      else
        timeout = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [account]);
  return account;
}
export type Mode = "login" | "signup";
export function authMessage(error: unknown, mode: Mode) {
  if (!(error instanceof ApiError))
    return "Could not reach Krikbuzz Live. Check your connection and try again.";
  if (error.status === 429)
    return "Too many attempts. Please wait before trying again.";
  if (error.status >= 500)
    return "The account service is temporarily unavailable. Please try again later.";
  if (mode === "login")
    return "Unable to log in. Check your email and password.";
  if (error.status === 409) return "Email already registered. Log in instead.";
  return "Unable to create your account. Check your details and try again.";
}

const fields = {
  name: "Full name",
  email: "Email address",
  password: "Password",
  confirm: "Confirm password",
};

export function AuthDialog({
  offline,
  initial,
  gate,
  close,
}: {
  initial: Mode;
  offline?: boolean;
  gate: Gate;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(initial);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const signup = mode === "signup";
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
      else document.querySelector("main")?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLInputElement>(signup ? "[name=name]" : "[name=email]")
      ?.focus({ preventScroll: true });
  }, [signup]);
  function switchMode(next: Mode) {
    if (busy || mode === next) return;
    setMode(next);
    setVisible(false);
    setError("");
    setErrors({});
  }
  function keyboard(event: KeyboardEvent<HTMLDialogElement>) {
    // Keep Tab in the dialog even on browsers that move focus to browser chrome.
    if (event.key !== "Tab") return;
    const controls = event.currentTarget.querySelectorAll<HTMLElement>(
      'input:enabled,button:enabled:not([tabindex="-1"])',
    );
    const first = controls[0],
      last = controls[controls.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || offline) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = signup ? String(data.get("name")) : undefined;
    const email = String(data.get("email")),
      password = String(data.get("password"));
    const issues = fieldErrors(
      email,
      password,
      name,
      signup ? String(data.get("confirm")) : undefined,
    );
    setErrors(issues);
    setError("");
    const first = Object.keys(issues)[0];
    if (first) {
      form.querySelector<HTMLInputElement>("[name=" + first + "]")?.focus();
      return;
    }
    setBusy(true);
    try {
      const account = await login(email, password, name);
      if (!ref.current?.open) return;
      saveSession(account);
      close();
    } catch (err) {
      setError(authMessage(err, mode));
    } finally {
      setBusy(false);
    }
  }

  function input(field: Field) {
    const secret = field === "password" || field === "confirm";
    const hint = field === "password" && signup;
    const described = [
      hint ? "password-rule" : "",
      errors[field] ? field + "-error" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <div className="fan-field" key={secret ? mode + field : field}>
        <label htmlFor={"fan-" + field}>{fields[field]}</label>
        <div className={secret ? "password" : ""}>
          <input
            id={"fan-" + field}
            name={field}
            required
            readOnly={busy}
            type={
              secret
                ? visible
                  ? "text"
                  : "password"
                : field === "email"
                  ? "email"
                  : "text"
            }
            autoComplete={
              secret ? (signup ? "new-password" : "current-password") : field
            }
            maxLength={
              field === "name" ? 80 : field === "email" ? 254 : undefined
            }
            aria-invalid={!!errors[field]}
            aria-describedby={described || undefined}
            onChange={() => {
              setErrors((previous) => ({ ...previous, [field]: undefined }));
              setError("");
            }}
          />
          {field === "password" && (
            <button
              type="button"
              aria-label={visible ? "Hide password" : "Show password"}
              aria-pressed={visible}
              onClick={() => setVisible(!visible)}
            >
              <Icon name={visible ? "hide" : "eye"} />
            </button>
          )}
        </div>
        {hint && (
          <small id="password-rule">
            At least 8 characters, up to 72 bytes.
          </small>
        )}
        {errors[field] && (
          <small className="problem" role="alert" id={field + "-error"}>
            {errors[field]}
          </small>
        )}
      </div>
    );
  }
  return (
    <dialog
      ref={ref}
      className="auth"
      aria-modal="true"
      aria-labelledby="auth-title"
      aria-describedby="auth-copy"
      onKeyDown={keyboard}
      onCancel={(event) => {
        event.preventDefault();
        if (!gate) close();
      }}
    >
      <div className="auth-layout">
        <div className="auth-intro">
          <Brand />
          <h2 id="auth-title">Don't miss a single ball.</h2>
          <p id="auth-copy">
            {gate === "expired"
              ? "Your free preview has ended. Create a free account to continue enjoying live cricket."
              : gate === "reauth"
                ? "You’re signed out. Log in or create an account to return to the match."
                : "Follow every over and see how your predictions stack up."}
          </p>
          <ul>
            {[
              "Live cricket scores",
              "Over predictions",
              "Live leaderboard",
              "Personal prediction history",
            ].map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
        {!gate && (
          <button
            type="button"
            className="auth-close"
            aria-label="Close"
            onClick={close}
          >
            ✕
          </button>
        )}
        <div className="auth-body">
          <div role="tablist" aria-label="Account access" className="auth-tabs">
            {(["login", "signup"] as const).map((tab) => (
              <button
                type="button"
                key={tab}
                id={tab + "-tab"}
                role="tab"
                aria-selected={mode === tab}
                aria-controls="account-panel"
                tabIndex={mode === tab ? 0 : -1}
                disabled={busy}
                onKeyDown={(event) => {
                  if (
                    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  ) {
                    event.preventDefault();
                    switchMode(
                      event.key === "Home"
                        ? "login"
                        : event.key === "End"
                          ? "signup"
                          : signup
                            ? "login"
                            : "signup",
                    );
                  }
                }}
                onClick={() => switchMode(tab)}
              >
                {tab === "login" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>
          <form
            id="account-panel"
            role="tabpanel"
            aria-labelledby={mode + "-tab"}
            onSubmit={submit}
            noValidate
            aria-busy={busy}
          >
            {signup && input("name")}
            {input("email")}
            {input("password")}
            {signup && input("confirm")}
            {error && (
              <p role="alert" className="problem">
                {error}
              </p>
            )}
            {error && !signup && (
              <p className="switch-copy">
                New to Krikbuzz Live?{" "}
                <button
                  className="link"
                  type="button"
                  onClick={() => switchMode("signup")}
                >
                  Create an account.
                </button>
              </p>
            )}
            {offline && <p role="status">Reconnect to log in or sign up.</p>}
            <button className="action" disabled={busy || offline}>
              {busy ? "Please wait…" : signup ? "Create account" : "Log in"}
            </button>
          </form>
          {(!error || signup) && (
            <p className="switch-copy">
              {signup ? "Already a fan? " : "New to Krikbuzz Live? "}
              <button
                className="link"
                type="button"
                disabled={busy}
                onClick={() => switchMode(signup ? "login" : "signup")}
              >
                {signup ? "Log in" : "Create an account."}
              </button>
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
