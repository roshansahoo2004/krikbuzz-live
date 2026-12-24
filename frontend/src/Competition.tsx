import { Icon } from "./Graphics";
import { useEffect, useState } from "react";
import { api, ApiError, type Session } from "./api";
import type { View } from "./live";
import { teams } from "../../backend/src/cricket";

const root = "matches/demo/";
const buckets = ["0-5", "6-10", "11+"] as const;
type Bucket = (typeof buckets)[number];
type PickRow = {
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: "PENDING" | "VOID" | "SETTLED";
  actualRuns: number | null;
  actualBucket: Bucket | null;
  points: number;
};
type WindowInfo = {
  cycle: number;
  innings: number;
  over: number | null;
  open: boolean;
  battingTeam: string;
  prediction: PickRow | null;
};
type History = { cycle: number; predictions: PickRow[]; totalPoints: number };
type Board = {
  cycle: number;
  leaderboard: {
    rank: number;
    userId: string;
    name: string;
    totalPoints: number;
    correct: number;
    settled: number;
  }[];
};
type Props = {
  view: View;
  account: Session | null;
  prompt: () => void;
  leaderboardFirst?: boolean;
};

function useRead<T>(
  path: string | null,
  version: string,
  account?: Session | null,
) {
  const [result, setResult] = useState<{
    path: string;
    key: string;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const key = path + ":" + version + ":" + attempt;
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    // Coalesce changes during reconnect replay.
    const timer = window.setTimeout(() => {
      api<T>(root + path, { auth: account, signal: abort.signal })
        .then((data) => {
          if (!abort.signal.aborted) setResult({ key, path, data });
        })
        .catch(() => {
          if (!abort.signal.aborted)
            setResult({ key, path, error: "Unable to refresh." });
        });
    }, 60);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [key, path, account]);
  const ready = result?.key === key;
  return {
    // Keep the current cycle visible during invalidation. Writes require a fresh read.
    data: result?.path === path ? result?.data : undefined,
    ready,
    feedback:
      ready && result.error ? (
        <p role="alert">
          {result.error}{" "}
          <button className="link" onClick={() => setAttempt((x) => x + 1)}>
            Retry
          </button>
        </p>
      ) : (
        <p>Loading…</p>
      ),
  };
}
function label(bucket: Bucket) {
  return bucket.replace("-", "–") + " runs";
}
export function targetKey(w: WindowInfo) {
  return [w.cycle, w.innings, w.over].join("/");
}
export function pickBody(w: WindowInfo, bucket: Bucket) {
  if (!w.open || !w.over || w.prediction) throw new Error("Over unavailable");
  return { innings: w.innings, over: w.over, bucket };
}
function PickForm({
  info,
  account,
  prompt,
  refresh,
  live,
}: {
  info: WindowInfo;
  account: Session | null;
  prompt: () => void;
  refresh: (message?: string) => void;
  live: boolean;
}) {
  const [choice, choose] = useState<Bucket>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<PickRow>();
  const [error, setError] = useState("");
  const pick = info.prediction ?? sent;
  async function send() {
    if (!account) {
      prompt();
      return;
    }
    if (!choice || busy || pick || !info.open || !live) return;
    setBusy(true);
    setError("");
    try {
      const { prediction } = await api<{ prediction: PickRow }>(
        root + "predictions",
        { auth: account, body: pickBody(info, choice), cycle: info.cycle },
      );
      setSent(prediction);
      refresh(
        "Prediction saved for innings " +
          prediction.innings +
          ", over " +
          prediction.over +
          ".",
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) refresh(err.message);
      else
        setError(
          err instanceof ApiError
            ? err.message
            : "Submission could not be confirmed. Check My Predictions before retrying.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="row">
        <p>
          {teams.find((t) => t.id === info.battingTeam)?.name} · Innings{" "}
          {info.innings}
          {info.over && " · Over " + info.over}
        </p>
        <strong
          className={"tag" + (pick || !live || !info.open ? " locked" : "")}
        >
          {pick ? "Submitted" : !live || !info.open ? "Locked" : "Open"}
        </strong>
      </div>
      {pick ? (
        <p role="status" className="picked">
          You picked {label(pick.bucket)} for over {pick.over}. Pending
          settlement.
        </p>
      ) : !info.open ? (
        <p>No upcoming over in this innings.</p>
      ) : account?.user.role === "ADMIN" ? (
        <p>Sign in with a fan account to predict.</p>
      ) : (
        <>
          <fieldset className="choices" disabled={busy || !live}>
            <legend className="sr-only">
              Pick the team runs for this over
            </legend>
            {buckets.map((bucket) => (
              <button
                key={bucket}
                aria-pressed={choice === bucket}
                onClick={() => choose(bucket)}
              >
                {bucket.replace("-", "–")} <small>runs</small>
              </button>
            ))}
          </fieldset>
          <button
            className="action"
            disabled={!live || busy || (!!account && !choice)}
            onClick={send}
          >
            {busy
              ? "Submitting…"
              : account
                ? "Submit prediction"
                : "Log in or sign up to predict"}
          </button>
        </>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
export function resultText(p: PickRow) {
  if (p.status === "VOID") return "Void · over not played";
  if (p.status === "PENDING") return "Pending settlement";
  return (
    p.actualRuns +
    (p.actualRuns === 1 ? " run (" : " runs (") +
    p.actualBucket +
    ") · +" +
    p.points +
    " pts"
  );
}
export function Competition({
  view,
  account,
  prompt,
  leaderboardFirst,
}: Props) {
  const state = view.game!.state;
  const [revision, refresh] = useState(0);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [previous, setPrevious] = useState(false);
  const cycle = previous ? state.cycle - 1 : state.cycle;
  const changes = [
    view.windowVersion,
    state.cycle,
    state.innings,
    revision,
  ].join(":");
  const windowInfo = useRead<WindowInfo>(
    "predictions/window",
    changes,
    account,
  );
  const info = windowInfo.data;
  const board = useRead<Board>(
    "leaderboard?cycle=" + cycle,
    cycle + ":" + view.boardVersion,
  );
  const mine = useRead<History>(
    account?.user.role === "FAN" ? "predictions/me?cycle=" + cycle : null,
    [view.boardVersion, revision, cycle].join(":"),
    account,
  );
  const live =
    windowInfo.ready &&
    view.status === "Live" &&
    info?.cycle === state.cycle &&
    info.innings === state.innings;
  return (
    <div className={"competition" + (leaderboardFirst ? " ranked" : "")}>
      <section className="panel card pick">
        <h2>
          <Icon name="target" />
          Predict the next over
        </h2>
        {info ? (
          <PickForm
            key={targetKey(info)}
            info={info}
            account={account}
            prompt={prompt}
            live={live}
            refresh={(message) => {
              setNotice(message ?? "");
              setPrevious(false);
              refresh((n) => n + 1);
            }}
          />
        ) : (
          windowInfo.feedback
        )}
        {notice && <p role="status">{notice}</p>}
        <small>
          <b>+10</b> exact · <b>+3</b> adjacent · <b>0</b> otherwise.
          <br />
          Extras count. Picks close on the first delivery.
        </small>
      </section>
      <section className="panel card ranks">
        <div className="row">
          <h2>
            <Icon name="cup" />
            Leaderboard
          </h2>
          {state.cycle > 1 ? (
            <select
              aria-label="Competition cycle"
              value={previous ? "past" : "current"}
              onChange={(e) => setPrevious(e.target.value === "past")}
            >
              <option value="current">Cycle {state.cycle} · Live</option>
              <option value="past">Cycle {state.cycle - 1} · Previous</option>
            </select>
          ) : (
            <small>Cycle {cycle}</small>
          )}
        </div>
        {!board.data ? (
          board.feedback
        ) : !board.data.leaderboard.length ? (
          <p className="empty">
            Be the first to score. Rankings appear after an over settles.
          </p>
        ) : (
          <div className="rank-scroll" tabIndex={0} aria-label="Rankings">
            <table aria-label="Leaderboard">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Fan</th>
                  <th>Correct</th>
                  <th>Settled</th>
                  <th>Pts</th>
                </tr>
              </thead>
              <tbody>
                {board.data.leaderboard.map((row) => (
                  <tr
                    key={row.userId}
                    className={row.userId === account?.user.id ? "active" : ""}
                  >
                    <td>
                      <span className={"rank r" + row.rank}>{row.rank}</span>
                    </td>
                    <th scope="row">
                      {row.name}
                      {row.userId === account?.user.id ? " (you)" : ""}
                    </th>
                    <td>{row.correct}</td>
                    <td>{row.settled}</td>
                    <td>
                      <b>{row.totalPoints}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {account?.user.role === "FAN" && (
        <section className="panel card mine">
          <div className="row">
            <h2>My Predictions · Cycle {cycle}</h2>
            <strong>{mine.data && mine.data.totalPoints + " pts"}</strong>
          </div>
          {!mine.data ? (
            mine.feedback
          ) : !mine.data.predictions.length ? (
            <p>No predictions in this cycle yet.</p>
          ) : (
            <ul aria-live="polite">
              {mine.data.predictions.map((p) => (
                <li key={p.innings + "-" + p.over} className="row">
                  <span>
                    Inn {p.innings} · Over {p.over} · {label(p.bucket)}
                  </span>
                  <b>
                    {p.status === "SETTLED" && (
                      <span className="tag">
                        {p.points === 10
                          ? "Exact"
                          : p.points === 3
                            ? "Adjacent"
                            : "Miss"}
                      </span>
                    )}{" "}
                    {resultText(p)}
                  </b>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
