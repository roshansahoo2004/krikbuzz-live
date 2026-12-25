import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { saveScore } from "./offline";
import { analyse, combine } from "./match";
import type { Game, Ball } from "./live";
type Page = { cycle: number; balls: Ball[]; nextBefore: number | null };
export async function archive(cycle: number, signal: AbortSignal) {
  let before: number | null = null;
  const rows: Ball[] = [];
  do {
    const page: Page = await api<Page>(
      "matches/demo/archive?cycle=" +
        cycle +
        (before ? "&before=" + before : ""),
      { signal },
    );
    if (
      page.cycle !== cycle ||
      (before && page.nextBefore && page.nextBefore >= before)
    )
      throw Error("Invalid page");
    rows.unshift(...page.balls);
    before = page.nextBefore;
  } while (before && !signal.aborted);
  return rows;
}
export function useArchive(game: Game, connected?: number, live = false) {
  const { cycle } = game.state;
  const [stored, set] = useState<{ cycle: number; balls: Ball[] } | undefined>(
    () => (game.restored ? { cycle, balls: game.feed } : undefined),
  );
  const [failed, fail] = useState(false);
  const [nonce, retry] = useState(0);
  // Refresh on reconnect and before the live cache can roll past the archive.
  const chunk = Math.floor(game.seq / 400);
  useEffect(() => {
    if (!navigator.onLine || game.restored) return;
    const abort = new AbortController();
    fail(false);
    archive(cycle, abort.signal)
      .then((balls) => {
        if (!abort.signal.aborted) set({ cycle, balls });
      })
      .catch(() => {
        if (!abort.signal.aborted) fail(true);
      });
    return () => abort.abort();
  }, [cycle, connected, chunk, nonce, game.restored]);
  const rows = useMemo(
    () =>
      combine(stored?.balls ?? [], game.feed, cycle, game.seq).map((b) => {
        const commentary = game.archivedLines?.get(b.seq);
        return commentary ? { ...b, commentary, source: "ai" as const } : b;
      }),
    [stored, game.feed, game.archivedLines, cycle, game.seq],
  );
  const valid =
    stored?.cycle === cycle &&
    (!rows.length
      ? game.state.legalBalls === 0 &&
        game.state.attempts === 0 &&
        game.state.innings === 1
      : rows.at(-1)!.seq === game.seq &&
        rows[0]!.innings === 1 &&
        rows[0]!.over === 1 &&
        rows[0]!.delivery === 1 &&
        rows.length === game.seq - rows[0]!.seq + 1);
  const periods = useMemo(
    () => (valid ? ([analyse(rows, 1), analyse(rows, 2)] as const) : undefined),
    [valid, rows],
  );
  useEffect(() => {
    if (live && valid && game.savedAt) saveScore(game, rows, game.savedAt);
  }, [live, valid, game, rows]);
  return {
    rows,
    periods,
    failed: failed || (stored?.cycle === cycle && !valid),
    retry: () => retry((n) => n + 1),
  };
}
export type Archive = ReturnType<typeof useArchive>;
