import { useId } from "react";
import { team, player, type Period } from "./match";
import { Icon, Flag } from "./Graphics";
import type { Archive } from "./useArchive";

type Key = "runs" | "total" | "rate" | "wickets";
const labels = {
  runs: "Runs per over",
  total: "Cumulative runs",
  rate: "Run rate",
  wickets: "Wickets lost",
};
function Graph({
  periods,
  metric,
  small = false,
}: {
  periods: readonly Period[];
  metric: Key;
  small?: boolean;
}) {
  const id = useId();
  const n = Math.max(...periods.map((p) => p.overs.length));
  if (!n)
    return <p className="empty">The chart starts with the first delivery.</p>;
  const bars = metric === "runs";
  const max = Math.max(
    ...periods.flatMap((p) => p.overs.map((o) => o[metric])),
  );
  const step = Math.max(1, Math.ceil(max / 4));
  const width = small ? 330 : 480,
    height = small ? 145 : 200;
  const gap = (width - 38) / Math.max(5, n),
    base = height - 22;
  const x = (i: number) => 30 + gap * (i + 0.5);
  const y = (v: number) => base - ((base - 14) * v) / (4 * step);
  const fill = (p: Period) =>
    p.team === "IND" ? "var(--blue)" : "var(--gold)";
  const summary = periods
    .map((p) => {
      const over = p.overs.at(-1);
      return (
        team(p.team) +
        (over
          ? " at over " +
            over.number +
            (over.complete ? "" : " in progress") +
            ", " +
            over[metric].toFixed(metric === "rate" ? 2 : 0)
          : " yet to start")
      );
    })
    .join(". ");
  return (
    <>
      <svg
        viewBox={"0 0 " + width + " " + height}
        className="chart"
        role="img"
        aria-labelledby={id}
      >
        <title id={id}>
          {labels[metric]} by over. {summary}. Dashed outlines mark unfinished
          overs.
        </title>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <path
              d={"M27 " + y(step * i) + " H" + (width - 4)}
              stroke="var(--line)"
              strokeDasharray={i ? "3 3" : ""}
            />
            <text x="21" y={y(step * i) + 4} textAnchor="end">
              {step * i}
            </text>
          </g>
        ))}
        {Array.from({ length: n }, (_, i) =>
          i === n - 1 ||
          (i % (n > 12 ? 3 : n > 8 ? 2 : 1) === 0 &&
            !(n > 8 && i === n - 2)) ? (
            <text key={i} x={x(i)} y={height - 4} textAnchor="middle">
              {i + 1}
            </text>
          ) : null,
        )}
        {periods.map((p) => (
          <g key={p.team}>
            {!bars && (
              <polyline
                points={p.overs
                  .map((o, i) => x(i) + "," + y(o[metric]))
                  .join(" ")}
                stroke={fill(p)}
                strokeWidth="2.8"
                fill="none"
              />
            )}
            {p.overs.map((o, i) => {
              const compare = periods.every((v) => v.overs.length);
              const w = Math.min(
                28,
                (gap * 0.68) / (compare ? periods.length : 1),
              );
              const center =
                x(i) +
                (compare && periods.length === 2 && bars
                  ? (p.team === "IND" ? -1 : 1) * w * 0.54
                  : 0);
              const top = y(o[metric]),
                changed = o.wickets > (p.overs[i - 1]?.wickets ?? 0);
              return (
                <g key={i} fill={fill(p)}>
                  <title>
                    {team(p.team)} · Over {i + 1}
                    {!o.complete ? " (partial)" : ""} · {labels[metric]}{" "}
                    {o[metric].toFixed(metric === "rate" ? 2 : 0)}
                  </title>
                  {bars ? (
                    <>
                      <rect
                        x={center - w / 2}
                        y={top}
                        width={w}
                        height={Math.max(1, base - top)}
                        rx={Math.min(3, w / 3)}
                        fillOpacity={o.complete ? 1 : 0.45}
                        stroke={fill(p)}
                        strokeDasharray={o.complete ? "" : "3 2"}
                      />
                      {changed && (
                        <circle
                          cx={center}
                          cy={top - 7}
                          r="3.4"
                          fill="var(--red)"
                        />
                      )}
                    </>
                  ) : (
                    <circle
                      cx={center}
                      cy={top}
                      r={o.complete ? 3 : 4}
                      stroke={fill(p)}
                      fill={o.complete ? fill(p) : "var(--panel)"}
                      strokeWidth="2"
                    />
                  )}
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      <div className="legend">
        {periods.map((p) => (
          <span key={p.team} className={p.team}>
            {team(p.team)}
          </span>
        ))}
        {bars && <span className="lost">Wicket</span>}
        <small>Overs</small>
      </div>
      {!small && (
        <details>
          <summary>View over data</summary>
          <table aria-label={labels[metric]}>
            <thead>
              <tr>
                <th>Over</th>
                {periods.map((p) => (
                  <th key={p.team}>{p.team}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: n }, (_, i) => (
                <tr key={i}>
                  <th scope="row">{i + 1}</th>
                  {periods.map((p) => {
                    const o = p.overs[i];
                    return (
                      <td key={p.team}>
                        {o
                          ? o[metric].toFixed(metric === "rate" ? 2 : 0) +
                            (o.complete ? "" : "*")
                          : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <small>* Over unfinished</small>
        </details>
      )}
    </>
  );
}
export function Waiting({ book }: { book: Archive }) {
  return (
    <div className="panel card" role="status">
      {book.failed ? (
        <>
          Delivery history unavailable.{" "}
          <button className="link" onClick={book.retry}>
            Retry
          </button>
        </>
      ) : (
        <div className="loading">Loading delivery history…</div>
      )}
    </div>
  );
}
export function Pulse({ book, innings }: { book: Archive; innings: number }) {
  return (
    <section className="panel card pulse">
      <div className="row">
        <h2>
          <Icon name="chart" />
          Runs per over
        </h2>
        <a href="#stats">
          All stats <Icon name="arrow" size={16} />
        </a>
      </div>
      {book.periods ? (
        <Graph periods={[book.periods[innings - 1]!]} metric="runs" small />
      ) : (
        <Waiting book={book} />
      )}
    </section>
  );
}
export function Analytics({ periods }: { periods: readonly Period[] }) {
  return (
    <div className="analytics">
      {(Object.keys(labels) as Key[]).map((k) => (
        <section className="panel card" key={k}>
          <h2>{labels[k]}</h2>
          <Graph periods={periods} metric={k} />
        </section>
      ))}
      {periods
        .filter((p) => p.board)
        .map((p) => (
          <section className="panel card" key={p.team}>
            <h2>
              <Flag id={p.team} />
              {team(p.team)} · Boundaries
            </h2>
            <div className="boundaries">
              <span>
                <b>{p.fours}</b> {p.fours === 1 ? "four" : "fours"}
              </span>
              <span>
                <b>{p.sixes}</b> {p.sixes === 1 ? "six" : "sixes"}
              </span>
              <span>
                <b>{p.fours * 4 + p.sixes * 6}</b> runs
              </span>
              {p.fours + p.sixes > 0 && (
                <div
                  className="split"
                  role="img"
                  aria-label={
                    p.fours * 4 +
                    " runs in fours and " +
                    p.sixes * 6 +
                    " in sixes"
                  }
                >
                  <i style={{ flex: p.fours * 4 }} />
                  <i style={{ flex: p.sixes * 6 }} />
                </div>
              )}
            </div>
            <h2>Partnerships</h2>
            {p.stands.map((row, i) => (
              <div className="fall" key={i}>
                <b>{i + 1}</b>
                <span>
                  {row.names.map(player).join(" & ")}
                  {!row.closed ? " *" : ""}
                </span>
                <strong>
                  {row.runs} ({row.balls})
                </strong>
              </div>
            ))}
            <small>Runs (legal balls) · Includes extras. * In progress</small>
          </section>
        ))}
    </div>
  );
}
