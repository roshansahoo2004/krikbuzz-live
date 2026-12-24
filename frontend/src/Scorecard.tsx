import { scoreboard, teams, type State } from "../../backend/src/cricket";
import { squads } from "../../backend/src/roster";
import { Flag } from "./Graphics";
import { player, team, type Period } from "./match";

export type TeamId = keyof typeof squads;

function PlayingXI({ id }: { id: TeamId }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <Flag id={id} /> {team(id)} Playing XI
        </h2>
        <span className="batting-status">Yet to bat</span>
      </div>
      <table className="playing-xi" aria-label="Batting statistics">
        <thead>
          <tr>
            {["Batter", "Status", "R", "B", "4s", "6s", "SR"].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {squads[id].map((person) => (
            <tr key={person.id}>
              <th scope="row">
                {person.name}
                <small>
                  {person.wicketkeeper ? "Wicketkeeper" : person.role}
                </small>
              </th>
              <td>Yet to bat</td>
              {["runs", "balls", "fours", "sixes", "strike rate"].map(
                (stat) => (
                  <td key={stat} aria-label={stat + " unavailable"}>
                    —
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Batting({
  p,
  state: s,
  board: b,
}: {
  p: Period;
  state: State;
  board: ReturnType<typeof scoreboard>;
}) {
  const current = p.team === s.battingTeam;
  const appeared = new Set(
    p.balls.flatMap((row) => [row.batter, row.nonStriker]),
  );
  if (current) {
    appeared.add(s.striker);
    appeared.add(s.nonStriker);
  }
  const unused = p.batting.filter((r) => !appeared.has(r.player));

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <Flag id={p.team} /> {team(p.team)} batting
        </h2>
        <b>
          {b.runs}/{b.wickets} · {b.overs} ov
        </b>
      </div>
      <table aria-label="Batting statistics">
        <thead>
          <tr>
            {["Batter", "R", "B", "4s", "6s", "SR"].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.batting
            .filter((r) => appeared.has(r.player))
            .map((r) => {
              const out = p.falls.find((f) => f.batter === r.player);
              return (
                <tr key={r.player} className={current && !out ? "active" : ""}>
                  <th scope="row">
                    {player(r.player)}
                    {current && r.player === s.striker ? " *" : ""}
                    <small>
                      {out
                        ? (out.wicket?.kind === "LBW" ? "lbw b " : "b ") +
                          player(out.bowler)
                        : "Not out"}
                    </small>
                  </th>
                  <td>
                    <b>{r.runs}</b>
                  </td>
                  <td>{r.balls}</td>
                  <td>{r.fours}</td>
                  <td>{r.sixes}</td>
                  <td>{r.strikeRate.toFixed(1)}</td>
                </tr>
              );
            })}
        </tbody>
      </table>
      <div className="partnership">
        Extras <b>{b.extras.total}</b> (Wd {b.extras.wides}, Nb{" "}
        {b.extras.noBalls})
        <span>
          Total{" "}
          <b>
            {b.runs}/{b.wickets}
          </b>
        </span>
      </div>
      {!!unused.length && (
        <p className="note">
          <b>{current ? "Yet to bat" : "Did not bat"}</b>{" "}
          {unused.map((r) => player(r.player)).join(", ")}
        </p>
      )}
    </section>
  );
}

function Bowling({
  id,
  opponent,
  state: s,
}: {
  id: TeamId;
  opponent: Period;
  state: State;
}) {
  const live = s.battingTeam === opponent.team;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{team(id)} bowling</h2>
        <small>vs {team(opponent.team)}</small>
      </div>
      <table aria-label="Bowling statistics">
        <thead>
          <tr>
            {["Bowler", "O", "M", "R", "W", "Econ"].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!opponent.bowling.length && (
            <tr>
              <td colSpan={6} className="bowling-empty">
                Bowling figures will appear after {team(opponent.team)} face
                their first delivery.
              </td>
            </tr>
          )}
          {opponent.bowling.map((r) => {
            const active = live && s.bowler === r.player;
            return (
              <tr key={r.player} className={active ? "active" : ""}>
                <th scope="row">
                  {player(r.player)}
                  {active && " *"}
                </th>
                <td>{r.overs}</td>
                <td>{opponent.maidens.get(r.player) ?? 0}</td>
                <td>{r.runs}</td>
                <td>
                  <b>{r.wickets}</b>
                </td>
                <td>{r.legalBalls ? r.economy.toFixed(2) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function Scorecard({
  periods,
  state: s,
  selected,
  onSelect,
}: {
  periods: readonly Period[];
  state: State;
  selected?: TeamId;
  onSelect: (id: TeamId) => void;
}) {
  // The two periods are indexed by batting side. Bowling belongs to the other period.
  const id = selected ?? teams.find((t) => t.id === s.battingTeam)!.id;
  const p = periods.find((v) => v.team === id)!;
  const opponent = periods.find((v) => v.team !== id)!;
  const board = id === s.battingTeam ? scoreboard(s) : p.board;
  return (
    <div className="scorecard stack">
      <div className="tabs" role="group" aria-label="Scorecard team">
        {teams.map((t) => {
          const runs =
            t.id === s.battingTeam
              ? s.runs
              : periods.find((v) => v.team === t.id)?.board?.runs;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={id === t.id}
              onClick={() => onSelect(t.id)}
            >
              <Flag id={t.id} />
              {t.name}
              <span>{runs ?? "Yet to bat"}</span>
            </button>
          );
        })}
      </div>
      {board ? (
        <Batting p={p} state={s} board={board} />
      ) : (
        <PlayingXI id={id} />
      )}
      <Bowling id={id} opponent={opponent} state={s} />
      {board && (
        <section className="panel card">
          <h2>Fall of wickets</h2>
          {p.falls.length ? (
            p.falls.map((f) => (
              <div className="fall" key={f.seq}>
                <b>
                  {f.scoreboard.runs}/{f.scoreboard.wickets}
                </b>
                {player(f.batter)}
                <small>{f.scoreboard.overs} ov</small>
              </div>
            ))
          ) : (
            <p>No wickets yet.</p>
          )}
        </section>
      )}
    </div>
  );
}
