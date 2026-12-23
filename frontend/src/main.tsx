import { StrictMode, useEffect, useState, type ReactNode } from "react";
import { AuthDialog, Brand, useSession, type Mode } from "./Auth";
import { useGuestAccess } from "./guest";
import { saveSession } from "./api";
import { Competition } from "./Competition";
import { Community } from "./Community";
import { createRoot } from "react-dom/client";
import { lineup, scoreboard, teams } from "../../backend/src/cricket";
import { follow, type Ball, type Game, type View } from "./live";
import "./style.css";

const teamName = (id: string) => teams.find((t) => t.id === id)?.name;
function badge(b: Ball) {
  if (b.wicket) return ["W", "wicket", "Wicket · " + b.wicket.kind];
  if (b.extras.wides)
    return [
      "Wd",
      "wide",
      b.totalRuns + " wide" + (b.totalRuns === 1 ? "" : "s"),
    ];
  if (b.extras.noBalls)
    return ["Nb", "no-ball", "No-ball · " + b.totalRuns + " total"];
  if (!b.batRuns) return ["•", "dot", "Dot ball"];
  return [
    String(b.batRuns),
    b.batRuns === 4 ? "four" : b.batRuns === 6 ? "six" : "run",
    b.batRuns + " run" + (b.batRuns === 1 ? "" : "s"),
  ];
}
function Chip({ ball }: { ball: Ball }) {
  const [label, kind, text] = badge(ball);
  return (
    <span className={"chip " + kind} title={text} aria-label={text}>
      {label}
    </span>
  );
}
function Score({ game, children }: { game: Game; children: ReactNode }) {
  const { state: s, seq, feed } = game;
  const board = scoreboard(s);
  const stats = lineup(s);
  const [table, setTable] = useState("Batting");
  const batting = table === "Batting";
  const recent = feed
    .filter((b) => b.cycle === s.cycle && b.innings === s.innings)
    .slice(0, 6)
    .reverse();
  const result = s.previousResult;
  return (
    <>
      <div className="title flex flex-wrap justify-between items-center gap-2">
        <div>
          <p className="kicker">
            T20 &nbsp; / &nbsp; Simulated match &nbsp; / &nbsp; Cycle {s.cycle}
          </p>
          <h1>
            India <span>vs</span> Australia
          </h1>
        </div>
        <code>Seq #{seq}</code>
      </div>
      <section className="hero" aria-label="Live score">
        <svg className="ground" viewBox="0 0 400 320" aria-hidden="true">
          <g transform="rotate(30 200 160)" stroke="currentColor" fill="none">
            {[110, 130, 150, 170, 190, 210].map((r) => (
              <ellipse key={r} cx="200" cy="160" rx={r} ry={r * 1.12} />
            ))}
            <rect x="140" y="72" width="120" height="176" rx="60" />
            <path d="M185 115h30v90h-30z M178 127h44 M178 193h44" />
          </g>
        </svg>
        <div className="relative">
          <p className="eyebrow">
            {s.innings === 1 ? "1st" : "2nd"} innings ·{" "}
            {teamName(s.battingTeam)} batting
          </p>
          <div className="score flex flex-wrap items-baseline gap-x-5">
            <strong aria-live="polite" aria-atomic="true">
              {s.runs}
              <span>/</span>
              {s.wickets}
            </strong>
            <p>
              {board.overs} <small>ov</small>
            </p>
          </div>
          <div className="metrics flex flex-wrap gap-y-3">
            {Object.entries({
              "Run rate": board.runRate.toFixed(2),
              "Balls left": board.ballsRemaining,
              Extras: board.extras.total,
              ...(s.target === null
                ? {}
                : {
                    Target: s.target,
                    "Req. rate": board.requiredRunRate?.toFixed(2),
                  }),
            }).map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
          {s.target !== null && (
            <p className="chase">
              Australia need {board.runsRequired} from {board.ballsRemaining}{" "}
              balls
            </p>
          )}
          {s.freeHit && (
            <p className="chase">Free hit on the next legal ball</p>
          )}
        </div>
        <div className="players relative grid grid-cols-3">
          <div>
            <small>Striker</small>
            <b>
              {s.striker} <i>*</i>
            </b>
          </div>
          <div>
            <small>Non-striker</small>
            <b>{s.nonStriker}</b>
          </div>
          <div>
            <small>Bowler</small>
            <b>{s.bowler}</b>
          </div>
        </div>
      </section>
      <div className="recent flex flex-wrap gap-3 items-center">
        <h2>Recent balls</h2>
        <div className="flex gap-1.5">
          {recent.length
            ? recent.map((ball) => <Chip key={ball.seq} ball={ball} />)
            : "Waiting for the first ball"}
        </div>
        {result && (
          <small>
            Last match ·{" "}
            {result.winner
              ? teamName(result.winner) +
                " won by " +
                result.margin +
                " " +
                result.by
              : "Tie"}
          </small>
        )}
      </div>
      {children}
      <div className="details grid gap-5 items-start">
        <section className="panel">
          <div className="tabs flex">
            {["Batting", "Bowling"].map((label) => (
              <button
                type="button"
                key={label}
                aria-pressed={table === label}
                onClick={() => setTable(label)}
              >
                {label}
              </button>
            ))}
          </div>
          <table aria-label={table + " statistics"}>
            <thead>
              <tr>
                {(batting
                  ? ["Batter", "R", "B", "4s", "6s", "SR"]
                  : ["Bowler", "O", "R", "W", "Econ"]
                ).map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {batting
                ? stats.batting.map((b) => (
                    <tr
                      key={b.player}
                      className={
                        b.out ? "out" : s.striker === b.player ? "active" : ""
                      }
                    >
                      <th scope="row">
                        {b.player}
                        {b.out ? " · out" : s.striker === b.player ? " *" : ""}
                      </th>
                      <td>{b.runs}</td>
                      <td>{b.balls}</td>
                      <td>{b.fours}</td>
                      <td>{b.sixes}</td>
                      <td>{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))
                : stats.bowling.map((b) => (
                    <tr
                      key={b.player}
                      className={s.bowler === b.player ? "active" : ""}
                    >
                      <th scope="row">{b.player}</th>
                      <td>{b.overs}</td>
                      <td>{b.runs}</td>
                      <td>{b.wickets}</td>
                      <td>{b.economy.toFixed(2)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </section>
        <section className="panel">
          <h2 className="feed-title">Ball by ball</h2>
          <ol
            className="feed"
            aria-label="Latest deliveries first"
            tabIndex={0}
          >
            {feed.map((b) => (
              <li className="flex items-center gap-3" key={b.seq}>
                <Chip ball={b} />
                <div className="grow">
                  <b>
                    {b.bowler} to {b.batter}
                  </b>
                  <small>
                    {b.commentary ?? badge(b)[2]}
                    {b.source === "ai"
                      ? " · AI"
                      : b.source === "fallback"
                        ? " · Score data"
                        : ""}
                    {b.matchComplete
                      ? " · Match ended"
                      : b.inningsComplete
                        ? " · Innings ended"
                        : ""}
                  </small>
                </div>
                <div className="text-right">
                  <b>
                    {b.scoreboard.runs}/{b.scoreboard.wickets}
                  </b>
                  <small>
                    Inn {b.innings} · {b.scoreboard.overs} ov
                  </small>
                </div>
              </li>
            ))}
          </ol>
          {!feed.length && <p className="p-5">No deliveries yet</p>}
        </section>
      </div>
    </>
  );
}

function App() {
  const account = useSession();
  const [auth, setAuth] = useState<Mode | null>(null);
  const [view, setView] = useState<View>({ status: "Connecting" });
  const gate = useGuestAccess(!!account, !!view.game);
  useEffect(() => follow(setView), []);
  return (
    <>
      <header>
        <div className="wrap flex items-center justify-between">
          <Brand />
          <div className="account">
            <div role="status" className={"status " + view.status}>
              {view.status}
            </div>
            {account ? (
              <>
                <span title={account.user.name}>{account.user.name}</span>
                <button onClick={() => saveSession(null)}>Log out</button>
              </>
            ) : (
              <>
                <button onClick={() => setAuth("login")}>Log in</button>
                <button className="signup" onClick={() => setAuth("signup")}>
                  Sign up
                </button>
              </>
            )}
          </div>
        </div>
      </header>
      {!account && (auth || gate) && (
        <AuthDialog
          gate={gate}
          initial={auth ?? (gate === "expired" ? "signup" : "login")}
          close={() => setAuth(null)}
        />
      )}
      <main className="wrap">
        {view.status === "Error" && (
          <p role="alert" className="notice">
            Match unavailable. Retrying automatically.{" "}
            <button onClick={() => location.reload()}>Reload</button>
          </p>
        )}
        {view.status === "Offline" && (
          <p className="notice">
            You’re offline. Updates will resume when you reconnect.
          </p>
        )}
        {view.game ? (
          <Score game={view.game}>
            <Competition
              key={account?.user.id ?? "guest"}
              view={view}
              account={account}
              prompt={() => setAuth("login")}
            />
            <Community
              key={"community-" + (account?.user.id ?? "guest")}
              view={view}
              account={account}
              prompt={() => setAuth("login")}
            />
          </Score>
        ) : (
          <p className="py-12" aria-live="polite">
            {view.status === "Connecting"
              ? "Loading simulated match…"
              : "Waiting for the match connection…"}
          </p>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
