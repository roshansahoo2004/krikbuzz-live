import { memo, useState, useRef, useLayoutEffect } from "react";
import { lineup, scoreboard, type State } from "../../backend/src/cricket";
import { Icon, Shirt, Flag } from "./Graphics";
import { analyse, badge, team, matchText, player, type Period } from "./match";
import type { Game, Ball, Status } from "./live";
function count(value: number, noun: string) {
  return value + " " + noun + (value === 1 ? "" : "s");
}

export const Chip = memo(function Chip({ ball }: { ball: Ball }) {
  const [label, kind, text] = badge(ball);
  return (
    <span className={"chip " + kind} role="img" title={text} aria-label={text}>
      {label}
    </span>
  );
});
const Recent = memo(function Recent({ balls }: { balls: Ball[] }) {
  const last = balls.slice(-10);
  return (
    <div className="recent">
      <h2>Recent balls</h2>
      <div className="strip">
        {last.length ? (
          last.map((b, i) => (
            <span
              key={b.seq}
              className={i && b.over !== last[i - 1]?.over ? "divide" : ""}
            >
              <Chip ball={b} />
            </span>
          ))
        ) : (
          <small>Waiting for the first delivery</small>
        )}
      </div>
    </div>
  );
});
function totals(period?: Period) {
  const b = period?.board;
  return b ? (
    <>
      {b.runs}/{b.wickets}
      <small>({b.overs} ov)</small>
    </>
  ) : null;
}
export function Score({
  game,
  periods,
  status,
}: {
  game: Game;
  periods?: readonly Period[];
  status: Status;
}) {
  const s = game.state,
    b = scoreboard(s),
    chase = s.innings === 2;
  const balls =
    periods?.[s.innings - 1]?.balls ??
    game.feed
      .filter((v) => v.cycle === s.cycle && v.innings === s.innings)
      .reverse();
  return (
    <section className="panel scoreboard" aria-label="Live score">
      <div className="hero">
        <div className="eyebrow">
          <span role="status" className={"status " + status}>
            {status}
          </span>
          {chase ? "2nd" : "1st"} innings · {team(s.battingTeam)} batting
        </div>
        <div className="score">
          <Flag id={s.battingTeam} />
          <b>{team(s.battingTeam)}</b>
          <strong>
            {s.runs}/{s.wickets}
          </strong>
          <span>({b.overs} ov)</span>
        </div>
        <div className="opposition">
          <Flag id={s.bowlingTeam} />
          <b>{team(s.bowlingTeam)}</b>
          {chase ? (
            <strong>{totals(periods?.[0]) ?? s.target! - 1}</strong>
          ) : (
            <span>Yet to bat</span>
          )}
        </div>
        <div className="situation">
          {chase
            ? "Australia need " +
              b.runsRequired +
              " from " +
              count(b.ballsRemaining, "ball")
            : count(b.ballsRemaining, "ball") + " remaining"}
          {s.freeHit && <b> • Free hit</b>}
        </div>
        <div className="metrics">
          {Object.entries({
            "Run rate": b.runRate.toFixed(2),
            ...(chase
              ? { "Req. rate": b.requiredRunRate?.toFixed(2), Target: s.target }
              : {
                  "This over": count(s.overRuns, "run"),
                  Extras: b.extras.total,
                }),
          }).map(([name, value]) => (
            <div key={name}>
              {name} <b>{value}</b>
            </div>
          ))}
        </div>
      </div>
      <Recent balls={balls} />
    </section>
  );
}
export function Crease({
  state: s,
  period,
}: {
  state: State;
  period?: Period;
}) {
  const stats = lineup(s);
  const bowler = stats.bowling.find((b) => b.player === s.bowler)!;
  const stand = period?.stands.at(-1);
  return (
    <section className="panel crease">
      <div className="panel-head">
        <h2>
          <Icon name="bat" />
          At the crease
        </h2>
        <a href="#scorecard">
          Full scorecard <Icon name="arrow" size={16} />
        </a>
      </div>
      <table aria-label="Current batting statistics">
        <thead>
          <tr>
            {["Batter", "R", "B", "4s", "6s", "SR"].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[s.striker, s.nonStriker].map((id) => {
            const b = stats.batting.find((v) => v.player === id)!;
            return (
              <tr key={id}>
                <th scope="row">
                  <div>
                    <Shirt id={id} />
                    {player(id)}
                    {id === s.striker && (
                      <span className="strike" aria-label="On strike">
                        *
                      </span>
                    )}
                  </div>
                </th>
                <td>
                  <b>{b.runs}</b>
                </td>
                <td>{b.balls}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{b.strikeRate.toFixed(1)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="partnership">
        Partnership{" "}
        <b>
          {period
            ? stand && !stand.closed
              ? stand.runs + " (" + count(stand.balls, "ball") + ")"
              : "0 (0 balls)"
            : "—"}
        </b>
        <span>
          Extras <b>{s.wides + s.noBalls}</b>
        </span>
      </div>
      <table aria-label="Current bowling statistics">
        <thead>
          <tr>
            {["Bowler", "O", "M", "R", "W", "Econ"].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">
              <div>
                <Shirt id={s.bowler} />
                {player(s.bowler)}
              </div>
            </th>
            <td>{bowler.overs}</td>
            <td>{period ? (period.maidens.get(s.bowler) ?? 0) : "—"}</td>
            <td>{bowler.runs}</td>
            <td>
              <b>{bowler.wickets}</b>
            </td>
            <td>{bowler.economy.toFixed(2)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

export function overReport(rows: Ball[], end: Ball) {
  const { scoreboard: s } = end;
  const balls = rows.filter(
    (b) =>
      b.innings === end.innings && b.cycle === end.cycle && b.seq <= end.seq,
  );
  // A partial bootstrap window cannot establish full innings figures.
  if (
    balls[0]?.over !== 1 ||
    balls[0]?.delivery !== 1 ||
    end.seq - balls[0].seq + 1 !== balls.length
  )
    return;
  const { batting, bowling } = analyse(balls, end.innings);
  const wickets = balls.filter((b) => b.over === end.over && b.wicket).length;
  const batters = batting
    .slice(0, s.wickets + 2)
    .filter(
      (p) =>
        !p.out &&
        (!end.inningsComplete || p.balls || p.player === end.nonStriker),
    )
    .map((p) => `${player(p.player)} ${p.runs} (${p.balls})`);
  const spell = bowling.find((p) => p.player === end.bowler)!;
  return [
    count(wickets, "wicket"),
    `${team(s.battingTeam)} ${s.runs}/${s.wickets}`,
    `CRR ${s.runRate.toFixed(2)}`,
    !end.inningsComplete && s.requiredRunRate !== null
      ? `RRR ${s.requiredRunRate.toFixed(2)}`
      : null,
    ...batters,
    `${player(end.bowler)} ${spell.wickets}/${spell.runs} (${spell.overs})`,
  ]
    .filter(Boolean)
    .join(" · ");
}
const Entry = memo(function Entry({ b, report }: { b: Ball; report?: string }) {
  const pos = b.scoreboard.legalBalls;
  const ballNumber =
    b.over -
    1 +
    "." +
    (pos - (b.over - 1) * 6 + (b.extras.wides || b.extras.noBalls ? 1 : 0));
  return (
    <li
      data-seq={b.seq}
      className={
        b.wicket ? "key-wicket" : b.batRuns >= 4 ? "key-boundary" : undefined
      }
    >
      {b.overComplete && (
        <div className="end-over">
          End of over {b.over}
          {b.overRuns !== undefined && " · " + count(b.overRuns, "run")}
          {report && <span> · {report}</span>}
        </div>
      )}
      <div className="delivery">
        <b>{ballNumber}</b>
        <Chip ball={b} />
        <div>
          <b>
            {player(b.bowler)} to {player(b.batter)}
          </b>
          <p>{matchText(b.commentary ?? badge(b)[2])}</p>
          <small>
            Inn {b.innings} ·{" "}
            {b.source === "ai" ? "AI commentary" : "Simulated commentary"}
            {!!b.detail?.milestones.length && (
              <strong className="milestone"> · Milestone</strong>
            )}
            {b.inningsComplete ? " · Innings closed" : ""}
          </small>
        </div>
        <strong>
          {b.scoreboard.runs}/{b.scoreboard.wickets}
        </strong>
      </div>
    </li>
  );
});
export function Timeline({ rows }: { rows: Ball[] }) {
  const [anchor, jump] = useState<number>();
  const [important, filter] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const visible = important
    ? rows.filter(
        (b) => b.wicket || b.batRuns >= 4 || b.detail?.milestones.length,
      )
    : rows;
  const first =
    anchor === undefined ? -1 : visible.findLastIndex((b) => b.seq <= anchor);
  const end = first < 0 ? visible.length : first + 1;
  const current = visible.slice(Math.max(0, end - 12), end).reverse();
  const scroll = useRef(0);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = scroll.current;
  }, [anchor, important]);
  function page(seq?: number) {
    scroll.current = 0;
    jump(seq);
    if (list.current) list.current.scrollTop = 0;
  }
  return (
    <section className="panel timeline">
      <div className="panel-head">
        <h2>
          <Icon name="radio" />
          Commentary
        </h2>
        <button
          aria-pressed={important}
          onClick={() => {
            filter(!important);
            page();
          }}
        >
          Highlights
        </button>
      </div>
      <ol
        ref={list}
        className="feed"
        tabIndex={0}
        aria-label="Latest deliveries first"
        onScroll={(e) => {
          scroll.current = e.currentTarget.scrollTop;
          if (scroll.current > 36 && anchor === undefined)
            jump(current[0]?.seq);
        }}
      >
        {current.map((b) => (
          <Entry
            b={b}
            key={b.seq}
            report={b.overComplete ? overReport(rows, b) : undefined}
          />
        ))}
      </ol>
      {!current.length && (
        <p className="note">
          {important
            ? "No boundaries, wickets or milestones yet."
            : "Waiting for the first delivery."}
        </p>
      )}
      <div className="pager">
        <button
          disabled={end <= 12}
          onClick={() => page(visible[end - 13]?.seq)}
        >
          Older balls
        </button>
        {anchor !== undefined && (
          <>
            <button
              disabled={end >= visible.length}
              onClick={() => page(visible[end + 11]?.seq)}
            >
              Newer balls
            </button>
            <button onClick={() => page()}>Latest ↑</button>
          </>
        )}
      </div>
    </section>
  );
}
