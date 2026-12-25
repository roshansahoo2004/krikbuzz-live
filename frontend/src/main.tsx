import {
  StrictMode,
  Component,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { AuthDialog, Brand, useSession, type Mode } from "./Auth";
import { useGuestAccess } from "./guest";
import { saveSession, type Session } from "./api";
import { Competition } from "./Competition";
import { Community } from "./Community";
import { createRoot } from "react-dom/client";
import { scoreboard } from "../../backend/src/cricket";
import { follow, type Game, type View } from "./live";
import { Analytics, Pulse, Waiting } from "./Charts";
import { useArchive } from "./useArchive";
import { Score, Crease, Timeline } from "./Score";
import { Scorecard, type TeamId } from "./Scorecard";
import { team } from "./match";
import { Flag, Icon } from "./Graphics";
import { DevicePanel, Updates } from "./Device";
import "./style.css";

const pages = {
  live: "Live Matches",
  scorecard: "Scorecard",
  stats: "Match Statistics",
  predictions: "Predictions",
  leaderboard: "Leaderboard",
  fans: "Fan Zone",
};
type Page = keyof typeof pages;
function route(): Page {
  const path = location.hash.slice(1);
  return Object.hasOwn(pages, path) ? (path as Page) : "live";
}
function Header({
  online,
  page,
  account,
  open,
}: {
  page: Page;
  online: boolean;
  account: Session | null;
  open: (m: Mode) => void;
}) {
  const [menu, show] = useState("");
  const [mode, set] = useState(
    document.documentElement.dataset.theme ?? "system",
  );
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    function outside(e: Event) {
      if (!header.current?.contains(e.target as Node)) show("");
    }
    function close(e: KeyboardEvent) {
      if (e.key === "Escape" && menu) {
        header.current
          ?.querySelector<HTMLButtonElement>('[data-trigger="' + menu + '"]')
          ?.focus();
        show("");
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);
  function toggle(name: string) {
    show(menu === name ? "" : name);
  }
  return (
    <header ref={header}>
      <div className="wrap mast">
        <a href="#live" onClick={() => show("")}>
          <Brand />
        </a>
        <button
          data-trigger="nav"
          aria-label="Navigation"
          aria-expanded={menu === "nav"}
          className="hamburger icon"
          onClick={() => toggle("nav")}
        >
          <Icon name={menu === "nav" ? "close" : "menu"} />
        </button>
        <nav aria-label="Main" className={menu === "nav" ? "expanded" : ""}>
          {Object.entries(pages).map(([key, name]) => (
            <a
              href={"#" + key}
              key={key}
              aria-current={key === page ? "page" : undefined}
              onClick={() => {
                show("");
                if (key === page) window.scrollTo(0, 0);
              }}
            >
              {name}
            </a>
          ))}
        </nav>
        <div className="account">
          <button
            className="icon"
            data-trigger="device"
            aria-label="Wicket notifications and app installation"
            title="Wicket notifications and app installation"
            aria-expanded={menu === "device"}
            onClick={() => toggle("device")}
          >
            <Icon name="bell" />
          </button>
          {menu === "device" && (
            <DevicePanel
              account={account}
              online={online}
              prompt={() => {
                show("");
                open("login");
              }}
            />
          )}
          <button
            data-trigger="theme"
            className="icon"
            aria-label={"Theme: " + mode}
            aria-expanded={menu === "theme"}
            title="Choose theme"
            onClick={() => toggle("theme")}
          >
            <Icon
              name={
                mode === "light" ? "sun" : mode === "dark" ? "moon" : "system"
              }
            />
          </button>
          {menu === "theme" && (
            <div className="popup" aria-label="Theme" role="group">
              {(["light", "dark", "system"] as const).map((m) => (
                <button
                  key={m}
                  aria-pressed={mode === m}
                  onClick={() => {
                    set(m);
                    document.documentElement.dataset.theme = m;
                    try {
                      localStorage.setItem("krikbuzz.theme", m);
                    } catch {
                      /* document only */
                    }
                    show("");
                    header.current
                      ?.querySelector<HTMLButtonElement>(
                        '[data-trigger="theme"]',
                      )
                      ?.focus();
                  }}
                >
                  <Icon
                    name={
                      m === "light" ? "sun" : m === "dark" ? "moon" : "system"
                    }
                  />
                  {m}
                </button>
              ))}
            </div>
          )}
          {account ? (
            <>
              <button
                data-trigger="profile"
                aria-label="Profile"
                aria-expanded={menu === "profile"}
                className="profile"
                onClick={() => toggle("profile")}
              >
                <b>{account.user.name[0]}</b>
                <span>{account.user.name}</span>
                <Icon name="down" size={16} />
              </button>
              {menu === "profile" && (
                <div className="popup">
                  <b>{account.user.name}</b>
                  <a href="#predictions" onClick={() => show("")}>
                    My predictions
                  </a>
                  <button
                    onClick={() => {
                      show("");
                      saveSession(null);
                    }}
                  >
                    Log out
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <button
                disabled={!online}
                onClick={() => {
                  show("");
                  open("login");
                }}
              >
                Log in
              </button>
              <button
                className="signup"
                disabled={!online}
                onClick={() => {
                  show("");
                  open("signup");
                }}
              >
                Sign up
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
function Centre({
  view,
  game,
  page,
  scoreTeam,
  selectTeam,
  account,
  prompt,
}: {
  view: View;
  game: Game;
  page: Page;
  scoreTeam?: TeamId;
  selectTeam: (id: TeamId) => void;
  account: Session | null;
  prompt: () => void;
}) {
  const s = game.state,
    book = useArchive(game, view.connected, view.status === "Live"),
    home = page === "live",
    result = s.previousResult;
  const p = book.periods?.[s.innings - 1];
  const milestone = book.rows.findLast(
    (b) => b.innings === s.innings && (b.wicket || b.overComplete),
  )?.scoreboard;
  const shared = { view, account, prompt };
  return (
    <>
      <div className="title">
        <div>
          <h1>
            {home ? (
              <>
                India <span>vs</span> Australia
              </>
            ) : (
              pages[page]
            )}
          </h1>
          <div className="kicker">
            <b>T20</b> Simulated match <i /> Cycle {s.cycle}
          </div>
        </div>
        {!home && (
          <a className="mini" href="#live">
            <Flag id={s.battingTeam} />
            {s.battingTeam} {s.runs}/{s.wickets} ({scoreboard(s).overs} ov)
            <span className={"status " + view.status}>{view.status}</span>
          </a>
        )}
        {home && (
          <a className="stats-link" href="#stats">
            <Icon name="chart" size={17} /> Match stats{" "}
            <Icon name="arrow" size={16} />
          </a>
        )}
      </div>
      <div className={"layout " + page}>
        {home && (
          <div className="main-stack">
            <Score game={game} periods={book.periods} status={view.status} />
            <Crease state={s} period={p} />
            <Timeline rows={book.rows} key={s.cycle} />
          </div>
        )}
        {page === "stats" &&
          (book.periods ? (
            <Analytics periods={book.periods} />
          ) : (
            <Waiting book={book} />
          ))}
        {page === "scorecard" &&
          (book.periods ? (
            <Scorecard
              periods={book.periods}
              state={s}
              selected={scoreTeam}
              onSelect={selectTeam}
            />
          ) : (
            <Waiting book={book} />
          ))}
        {page !== "stats" && page !== "fans" && (
          <div className="rail">
            <Competition
              {...shared}
              key={account?.user.id ?? "guest"}
              leaderboardFirst={page === "leaderboard"}
            />
            {home && <Pulse book={book} innings={s.innings} />}
          </div>
        )}
        <div hidden={page !== "fans"}>
          <Community
            {...shared}
            active={page === "fans"}
            key={account?.user.id ?? "guest"}
          />
        </div>
      </div>
      <footer>
        <span>
          Simulated cricket match featuring real player names. Scores, events
          and performances are computer-generated. Not an official live
          broadcast.
        </span>
        <span>
          Fixed historical selections inspired by the 2024 T20 World Cup squads.
        </span>
        {result && (
          <span>
            Last match ·{" "}
            {result.winner
              ? team(result.winner) +
                " won by " +
                result.margin +
                " " +
                (result.margin === 1 ? result.by.slice(0, -1) : result.by)
              : "Tie"}
          </span>
        )}
        <code>Seq #{game.seq}</code>
      </footer>
      <div className="sr-only" role="status" aria-atomic="true">
        {team(s.battingTeam)} batting.{" "}
        {milestone &&
          milestone.runs +
            " for " +
            milestone.wickets +
            " after " +
            milestone.overs +
            " overs."}
      </div>
    </>
  );
}
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="panel card" role="alert">
        This view couldn’t load.{" "}
        <button
          className="link"
          onClick={() => this.setState({ failed: false })}
        >
          Retry
        </button>{" "}
        <a href="#live">Live matches</a>
      </p>
    ) : (
      this.props.children
    );
  }
}
function App() {
  const account = useSession();
  const [auth, setAuth] = useState<Mode | null>(null);
  const [view, setView] = useState<View>({ status: "Connecting" });
  const [page, setPage] = useState(route);
  // Keep the fan's choice even if a reconnect replaces the entire match view.
  const [scoreTeam, selectTeam] = useState<TeamId>();
  const [attempt, retry] = useState(0);
  const gate = useGuestAccess(!!account, !!view.game);
  useEffect(() => follow(setView), [attempt]);
  useEffect(() => {
    const change = () => {
      setPage(route());
      window.scrollTo(0, 0);
      document.querySelector("main")?.focus({ preventScroll: true });
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    document.title = pages[page] + " · Krikbuzz Live";
  }, [page]);
  return (
    <>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.querySelector("main")?.focus();
        }}
      >
        Skip to match
      </a>
      <Header
        page={page}
        account={account}
        open={setAuth}
        online={view.status === "Live"}
      />
      <Updates />
      {!account && (auth || gate) && (
        <AuthDialog
          offline={view.status !== "Live"}
          gate={gate}
          initial={auth ?? (gate === "expired" ? "signup" : "login")}
          close={() => setAuth(null)}
        />
      )}
      <main id="main" tabIndex={-1} className="wrap">
        {["Error", "Offline", "Reconnecting"].includes(view.status) && (
          <div role="status" className="notice">
            {view.status === "Offline"
              ? view.game
                ? "Offline — showing last saved scorecard. "
                : "Offline — no saved scorecard available. "
              : view.status === "Error"
                ? "Match unavailable."
                : "Reconnecting…"}{" "}
            {view.game?.savedAt && (
              <span>
                Last synced {new Date(view.game.savedAt).toLocaleString()}.{" "}
              </span>
            )}
            Reconnect to use account, prediction, chat and AI actions.{" "}
            <button className="link" onClick={() => retry((n) => n + 1)}>
              Retry
            </button>
          </div>
        )}
        <Boundary>
          {view.game ? (
            <Centre
              page={page}
              scoreTeam={scoreTeam}
              selectTeam={selectTeam}
              game={view.game}
              view={view}
              account={account}
              prompt={() => setAuth("login")}
            />
          ) : view.status === "Offline" ? (
            <section className="panel card">
              <h1>Match unavailable offline</h1>
              <p>Open a match online once to save its scorecard.</p>
            </section>
          ) : (
            <section className="loading" role="status">
              <h1>Loading simulated match…</h1>
              <div className="skeleton" />
            </section>
          )}
        </Boundary>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
