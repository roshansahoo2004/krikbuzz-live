import { useEffect, useState } from "react";
import { api, ApiError, session, type Session } from "./api";
import { Icon } from "./Graphics";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
let install: InstallEvent | undefined;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  install = event as InstallEvent;
});
function standalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
let installed = standalone();
window.addEventListener("appinstalled", () => {
  install = undefined;
  installed = true;
});

export function Updates() {
  const [waiting, set] = useState<ServiceWorker>();
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const worker = navigator.serviceWorker;
    let closed = false;
    let timer: number | undefined;
    const message = (e: MessageEvent) => {
      if (e.data === "show-match") location.hash = "live";
    };
    worker.addEventListener("message", message);
    void worker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        if (closed) return;
        function ready() {
          if (!closed && reg.waiting && worker.controller) set(reg.waiting);
        }
        ready();
        reg.installing?.addEventListener("statechange", ready);
        reg.onupdatefound = () =>
          reg.installing?.addEventListener("statechange", ready);
        timer = window.setInterval(() => {
          if (navigator.onLine) void reg.update().catch(() => {});
        }, 3600000);
      })
      .catch(() => {
        /* No worker on unsupported hosts. Live viewing remains available. */
      });
    return () => {
      closed = true;
      window.clearInterval(timer);
      worker.removeEventListener("message", message);
    };
  }, []);
  if (!waiting) return null;
  return (
    <button
      className="update"
      onClick={() => {
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => location.reload(),
          { once: true },
        );
        waiting.postMessage("apply-update");
      }}
    >
      Update available · Reload app
    </button>
  );
}

type Device = { id: string; team: string; fingerprint: string };
async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
function Alerts({ account, online }: { account: Session; online: boolean }) {
  const [manager, setManager] = useState<PushManager>();
  const [device, setDevice] = useState<Device>();
  const [team, select] = useState("ALL");
  const [publicKey, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, say] = useState("Checking this device…");
  const [permission, permit] = useState(Notification.permission);
  useEffect(() => {
    let closed = false;
    if (!online) return;
    void (async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active) {
        say("Alerts require the production app on HTTPS or localhost.");
        return;
      }
      const [sub, config, data] = await Promise.all([
        reg.pushManager.getSubscription(),
        api<{ publicKey: string | null }>("push/public-key"),
        api<{ devices: Device[] }>("push/preferences", { auth: account }),
      ]);
      const hash = sub && (await fingerprint(sub.endpoint));
      const registered = data.devices.find((d) => d.fingerprint === hash);
      if (closed) return;
      setManager(reg.pushManager);
      setKey(config.publicKey ?? "");
      setDevice(registered);
      select(registered?.team ?? "ALL");
      say(
        config.publicKey
          ? ""
          : "Wicket alerts are unavailable. Server setup is required.",
      );
    })().catch(() => {
      if (!closed) say("Could not load settings. Close and reopen to retry.");
    });
    return () => {
      closed = true;
    };
  }, [account, online]);
  async function action(kind: "enable" | "disable" | "test" | "save") {
    if (!manager || busy || !online) return;
    setBusy(true);
    say("");
    try {
      if (kind === "enable") {
        const grant =
          Notification.permission === "default"
            ? await Notification.requestPermission()
            : Notification.permission;
        permit(grant);
        if (grant !== "granted") {
          if (grant === "default") say("Permission was not granted.");
          return;
        }
        const key = Uint8Array.from(
          atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        );
        const sub = await manager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        if (session() !== account) {
          await sub.unsubscribe();
          return;
        }
        const saved = await api<Device>("push/subscribe", {
          auth: account,
          body: { team, subscription: sub.toJSON() },
        });
        if (session() !== account) {
          await sub.unsubscribe();
          return;
        }
        setDevice(saved);
        select(saved.team);
        say("Wicket notifications enabled.");
      } else if (device) {
        const id = device.id;
        if (kind === "disable") {
          await api("push/subscribe", {
            auth: account,
            method: "DELETE",
            body: { id },
          });
          setDevice(undefined);
          await (await manager.getSubscription())?.unsubscribe();
          say("Notifications disabled.");
        } else if (kind === "test") {
          await api("push/test", { auth: account, body: { id } });
          say("Test accepted by the push service.");
        } else {
          await api("push/preferences", {
            auth: account,
            method: "PATCH",
            body: { id, team },
          });
          setDevice({ ...device, team });
          say("Preferences saved.");
        }
      }
    } catch (e) {
      if (e instanceof ApiError && [404, 410].includes(e.status))
        setDevice(undefined);
      say(
        e instanceof ApiError
          ? e.status === 429
            ? "Try again in " + e.retryAfter + " seconds."
            : e.message
          : "Push service unavailable. Check browser settings and retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        {device ? "Subscribed on this device" : "Not subscribed on this device"}
      </p>
      <label>
        Notify me when a batter is dismissed
        <select
          aria-label="Wicket filter"
          value={team}
          onChange={(e) => select(e.target.value)}
          disabled={busy || !online}
        >
          <option value="ALL">All wickets</option>
          <option value="IND">India wickets</option>
          <option value="AUS">Australia wickets</option>
        </select>
      </label>
      {permission === "denied" && (
        <p>
          Notifications blocked. Change this site's permissions in your browser.
        </p>
      )}
      {device ? (
        <>
          {team !== device.team && (
            <button
              className="action"
              disabled={!online || busy}
              onClick={() => void action("save")}
            >
              Save preferences
            </button>
          )}
          <button
            disabled={!online || busy || !publicKey || permission !== "granted"}
            onClick={() => void action("test")}
          >
            Send test notification
          </button>
          <button
            disabled={!online || busy}
            onClick={() => void action("disable")}
          >
            Disable wicket notifications
          </button>
        </>
      ) : (
        <button
          className="action"
          disabled={!online || busy || !publicKey || permission === "denied"}
          onClick={() => void action("enable")}
        >
          Enable wicket notifications
        </button>
      )}
      <small role="status">
        {!online
          ? "Reconnect to manage alerts."
          : busy
            ? "Please wait…"
            : notice}
      </small>
    </>
  );
}
export function DevicePanel({
  account,
  online,
  prompt,
}: {
  account: Session | null;
  online: boolean;
  prompt: () => void;
}) {
  const [manual, guide] = useState(false);
  const [done, finish] = useState(installed);
  useEffect(() => {
    const hide = () => finish(true);
    window.addEventListener("appinstalled", hide);
    return () => window.removeEventListener("appinstalled", hide);
  }, []);
  async function installApp() {
    const event = install;
    if (!event) {
      guide(true);
      return;
    }
    install = undefined;
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === "accepted") finish(true);
    } catch {
      guide(true);
    }
  }
  return (
    <section className="popup device" aria-label="App settings">
      <h2>Wicket notifications</h2>
      <p>Follow dismissals in the simulated match.</p>
      {!(
        "Notification" in window &&
        "serviceWorker" in navigator &&
        "PushManager" in window
      ) ? (
        <p>
          Push is unavailable here. On supported iPhones and iPads, open the
          installed app from the Home Screen.
        </p>
      ) : !account ? (
        <button disabled={!online} onClick={prompt}>
          Log in to manage alerts
        </button>
      ) : (
        <Alerts key={account.user.id} account={account} online={online} />
      )}
      {!done && (
        <>
          <button className="install" onClick={() => void installApp()}>
            <Icon name="install" size={17} />
            Install app
          </button>
          {manual && (
            <p role="status">
              On iPhone or iPad, open Safari and choose Share → Add to Home
              Screen. Elsewhere, look for Install app or Add to Home screen in
              your browser menu. Some browsers offer neither.
            </p>
          )}
        </>
      )}
    </section>
  );
}
