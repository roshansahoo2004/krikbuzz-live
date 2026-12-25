import { Icon } from "./Graphics";
import { useVoice } from "./voice";
import { matchText, team } from "./match";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Session } from "./api";
import { mergeChat, type Chat, type View } from "./live";

const root = "matches/demo/";
type Props = {
  account: Session | null;
  view: View;
  prompt: () => void;
  active?: boolean;
};
type History = { mine?: string[]; messages: Chat[]; nextBefore: string | null };
type Recap = {
  cycle: number;
  innings: number;
  battingTeam: string;
  highlights: string[] | null;
};
type Reports = { enabled: boolean; askAvailable: boolean; summaries: Recap[] };
export function feedback(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 429)
      return (
        "Limit reached. Try again in " + (e.retryAfter || 10) + " seconds."
      );
    if (e.status === 503 && e.retryAfter > 0)
      return e.message + " Try again in " + e.retryAfter + " seconds.";
    if ([400, 422, 503].includes(e.status)) return e.message;
  }
  return "Connection interrupted. Please retry.";
}
function FanChat({
  view,
  account,
  prompt,
  active,
  draft,
  setDraft,
}: Props & { draft: string; setDraft: (s: string) => void }) {
  const cycle = view.game!.state.cycle;
  const [history, setHistory] = useState<History>();
  const [loadingOlder, setOlder] = useState(false);
  const [problem, setProblem] = useState("");
  const [retry, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [away, setAway] = useState(false);
  const [sent, remember] = useState<string[]>([]);
  const rows = useMemo(
    () => mergeChat(history?.messages ?? [], view.messages ?? [], cycle),
    [history, view.messages, cycle],
  );
  useLayoutEffect(() => {
    const box = scroll.current;
    if (box && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [rows, active]);
  useEffect(() => {
    const abort = new AbortController();
    let timer: number;
    async function load() {
      try {
        const page = await api<History>(root + "chat?cycle=" + cycle, {
          auth: account,
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        setHistory((old) => {
          // If we missed more than a page, restart at the latest page with its own older cursor.
          if (
            !old?.messages.length ||
            !page.messages.some((m) => m.id === old.messages.at(-1)?.id)
          )
            return page;
          return {
            ...old,
            mine: [...(old.mine ?? []), ...(page.mine ?? [])].slice(-200),
            messages: mergeChat(old.messages, page.messages, cycle),
          };
        });
        setProblem("");
      } catch {
        if (!abort.signal.aborted) setProblem("Could not load chat.");
      }
      if (!abort.signal.aborted) timer = window.setTimeout(load, 20000);
    }
    void load();
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [cycle, view.connected, retry, account]);
  async function older() {
    if (!history?.nextBefore || loadingOlder) return;
    setOlder(true);
    atEnd.current = false;
    try {
      const page = await api<History>(
        root + "chat?cycle=" + cycle + "&before=" + history.nextBefore,
        { auth: account },
      );
      setHistory((old) =>
        old?.nextBefore === history.nextBefore
          ? {
              mine: [...(page.mine ?? []), ...(old.mine ?? [])],
              nextBefore: page.nextBefore,
              messages: mergeChat(page.messages, old.messages, cycle),
            }
          : old,
      );
      setProblem("");
    } catch {
      setProblem("Could not load older messages.");
    } finally {
      setOlder(false);
    }
  }
  async function send() {
    if (view.status !== "Live") return;
    if (!account) return prompt();
    if (busy || !draft.trim()) return;
    setBusy(true);
    setNotice("");
    try {
      const { message } = await api<{ message: Chat }>(root + "chat", {
        body: { text: draft.trim() },
        auth: account,
      });
      setHistory((old) => ({
        mine: old?.mine,
        nextBefore: old?.nextBefore ?? null,
        messages: mergeChat(old?.messages ?? [], [message], cycle),
      }));
      remember((last) => [...last.slice(-199), message.id]);
      setDraft("");
    } catch (e) {
      setNotice(feedback(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel card conversation">
      <div className="row">
        <h2>
          <Icon name="chat" />
          Fan Chat
        </h2>
        <span className="tag">{view.status}</span>
      </div>
      {problem && (
        <p className="problem" role="alert">
          {problem}{" "}
          <button className="link" onClick={() => refresh((n) => n + 1)}>
            Retry
          </button>
        </p>
      )}
      <div
        className="messages"
        role="log"
        tabIndex={0}
        aria-label="Fan messages"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
          setAway(!atEnd.current);
        }}
      >
        {history?.nextBefore && rows.length < 200 && (
          <button disabled={loadingOlder} className="link" onClick={older}>
            {loadingOlder ? "Loading…" : "Earlier messages"}
          </button>
        )}
        {!rows.length && !problem && (
          <p className="empty">
            {history ? "Start the conversation this match." : "Loading chat…"}
          </p>
        )}
        {rows.map((m) => (
          <article
            key={m.id}
            className={
              sent.includes(m.id) || history?.mine?.includes(m.id) ? "own" : ""
            }
          >
            <div className="row">
              <b>
                {m.name}
                {sent.includes(m.id) || history?.mine?.includes(m.id)
                  ? " · You"
                  : ""}
              </b>
              <time dateTime={m.createdAt}>
                {new Date(m.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            </div>
            <p>{m.text}</p>
          </article>
        ))}
      </div>
      {away && (
        <button
          className="link"
          onClick={() => {
            const el = scroll.current!;
            el.scrollTop = el.scrollHeight;
          }}
        >
          Latest messages ↓
        </button>
      )}
      {account ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div className="row">
            <label htmlFor="fan-text">Your message</label>
            <small>{draft.length}/300</small>
          </div>
          <div className="composer">
            <input
              id="fan-text"
              value={draft}
              readOnly={busy}
              maxLength={300}
              placeholder="Talk about this over…"
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              className="action"
              disabled={view.status !== "Live" || busy || !draft.trim()}
            >
              {busy ? "Checking…" : "Send"}
            </button>
          </div>
          <small>
            AI moderated · Keep it respectful. Avoid personal details.
          </small>
          {notice && (
            <p className="problem" role="alert">
              {notice}
            </p>
          )}
        </form>
      ) : (
        <button
          className="action"
          disabled={view.status !== "Live"}
          onClick={prompt}
        >
          Log in to chat
        </button>
      )}
    </section>
  );
}
const suggestions = [
  "Who is the top scorer?",
  "What is the current run rate?",
  "Who has taken the most wickets?",
  "What happened in the last over?",
];
function Ask({ enabled, active }: { enabled?: boolean; active: boolean }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    question: string;
    answer?: string;
    error?: string;
  }>();
  const voice = useVoice(
    active,
    setQuestion,
    result?.answer && !result.answer.startsWith("That information")
      ? matchText(result.answer)
      : undefined,
  );
  async function send(q: string) {
    if (!active || voice.listening || !q.trim() || busy) return;
    setQuestion(q);
    setBusy(true);
    setResult(undefined);
    try {
      const { answer } = await api<{ answer: string }>(root + "ask", {
        body: { question: q },
      });
      setResult({ question: q, answer });
    } catch (e) {
      setResult({ question: q, error: feedback(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel card conversation">
      <div className="row">
        <h2>
          <Icon name="ai" />
          Ask the Match
        </h2>
        <span className="tag">AI assistant</span>
      </div>
      <p>
        Grounded in simulated match data.
        {enabled === false
          ? " AI offline. Standard statistics are still available."
          : ""}
      </p>
      <div className="suggestions">
        {suggestions.map((q) => (
          <button
            key={q}
            disabled={!active || voice.listening || busy}
            onClick={() => void send(q)}
          >
            {q}
          </button>
        ))}
      </div>
      <div className="answer" role="status">
        {busy ? (
          "Checking the scorebook…"
        ) : result ? (
          <>
            <b>{result.question}</b>
            <p>{result.answer ? matchText(result.answer) : result.error}</p>
            {voice.playable &&
              result.answer &&
              !result.answer.startsWith("That information") && (
                <button
                  type="button"
                  className="speak"
                  disabled={!active}
                  onClick={voice.read}
                >
                  <Icon name={voice.speaking ? "stop" : "speaker"} size={16} />
                  {voice.speaking ? "Stop speaking" : "Read aloud"}
                </button>
              )}
            {result.answer && (
              <small>
                {result.answer.startsWith("That information")
                  ? "Unavailable in the scorebook"
                  : "Verified match data"}
              </small>
            )}
            {result.error && (
              <button
                className="link"
                disabled={!active || voice.listening}
                onClick={() => void send(result.question)}
              >
                Retry
              </button>
            )}
          </>
        ) : (
          "Ask about scores, overs or player stats."
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(question);
        }}
      >
        <label htmlFor="ask-input">Your question</label>
        <div className="composer">
          <input
            id="ask-input"
            readOnly={voice.listening}
            maxLength={300}
            value={question}
            placeholder="How many balls are left?"
            onChange={(e) => setQuestion(e.target.value)}
          />
          {voice.supported && (
            <button
              className="mic"
              type="button"
              onClick={voice.toggle}
              aria-pressed={voice.listening}
              aria-label={
                voice.listening ? "Stop listening" : "Start listening"
              }
              disabled={busy || !active}
            >
              <Icon name={voice.listening ? "stop" : "mic"} />
            </button>
          )}
          <button
            className="action"
            disabled={!active || voice.listening || busy || !question.trim()}
          >
            Ask
          </button>
        </div>
        <small role="status">{voice.message}</small>
        <small className="speech-note">
          {voice.supported
            ? "Voice input may send speech to your browser provider and require internet. Review the text before asking."
            : "Voice input unavailable in this browser. Type a question instead."}
        </small>
      </form>
    </section>
  );
}
export function Community(props: Props) {
  const [draft, setDraft] = useState("");
  const { view } = props;
  const { cycle, innings } = view.game!.state;
  const [reports, setReports] = useState<Reports>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    let timer: number;
    async function load() {
      try {
        const info = await api<Reports>(root + "summaries", {
          signal: abort.signal,
        });
        if (!abort.signal.aborted) {
          setReports(info);
          setError(false);
        }
      } catch {
        if (!abort.signal.aborted) setError(true);
      }
      if (!abort.signal.aborted) timer = window.setTimeout(load, 20000);
    }
    void load();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [cycle, innings, view.summaryVersion, view.connected]);
  return (
    <div className="zone">
      <FanChat {...props} key={cycle} draft={draft} setDraft={setDraft} />
      <Ask
        enabled={reports?.askAvailable}
        active={!!props.active && view.status === "Live"}
      />
      {error && <p role="alert">Innings summaries unavailable. Retrying…</p>}
      {reports?.summaries.map((r) => (
        <section key={r.cycle + "-" + r.innings} className="panel card recap">
          <div className="row">
            <h2>
              {team(r.battingTeam)} · Innings {r.innings}
            </h2>
            <span className="tag">Cycle {r.cycle}</span>
          </div>
          {r.highlights ? (
            <>
              <p>AI innings summary</p>
              <ul>
                {r.highlights.map((line) => (
                  <li key={line}>{matchText(line)}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>
              {reports.enabled
                ? "AI summary pending or unavailable."
                : "AI summary unavailable."}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
