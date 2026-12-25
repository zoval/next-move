import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteGame, fetchGames, isAbortError } from '../lib/api';
import { SyncChessComModal } from '../components/SyncChessComModal';
import type { GameSummaryRecord, SyncChessComResult } from '../types';

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function formatPlayer(name: string, rating: number | null): string {
  return rating ? `${name} (${rating})` : name;
}

export function GamesPage() {
  const [games, setGames] = useState<GameSummaryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'chesscom' | 'manual'>('all');
  const [analyzedFilter, setAnalyzedFilter] = useState<'all' | 'true' | 'false'>('all');
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [deletingIds, setDeletingIds] = useState<Set<number>>(() => new Set());

  const abortRef = useRef<AbortController | null>(null);

  const loadGames = useCallback(
    async (opts?: { append?: boolean; cursor?: string | null }) => {
      const append = Boolean(opts?.append);
      if (append && !opts?.cursor) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoadingMore(false);
        setLoading(true);
      }
      setError(null);

      try {
        const result = await fetchGames({
          search: search.trim() || undefined,
          source: sourceFilter,
          analyzed: analyzedFilter,
          cursor: append ? (opts?.cursor ?? undefined) : undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        setGames((prev) => (append ? [...prev, ...result.games] : result.games));
        setNextCursor(result.nextCursor);
        setHasMore(result.hasMore);
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load games.');
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
          setLoadingMore(false);
          abortRef.current = null;
        }
      }
    },
    [search, sourceFilter, analyzedFilter]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadGames();
    }, 120);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadGames]);

  const handleSynced = (result: SyncChessComResult) => {
    setSyncNotice(
      `Synced ${result.totalFetched} finished games from Chess.com: ${result.importedCount} added, ${result.skippedCount} already in archive.`
    );
    void loadGames();
  };

  const handleDelete = async (id: number) => {
    setDeletingIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    try {
      await deleteGame(id);
      setGames((prev) => prev.filter((g) => g.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete game.');
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const hasFilters =
    search.trim().length > 0 || sourceFilter !== 'all' || analyzedFilter !== 'all';

  return (
    <main className="page-shell">
      <section className="archive-header">
        <div>
          <h1 className="archive-title">NEXT MOVE</h1>
          <div className="checker-subrow">
            <div className="checker-strip" aria-hidden="true">
              {Array.from({ length: 24 }, (_, idx) => {
                const row = Math.floor(idx / 12);
                const col = idx % 12;
                const isDark = (row + col) % 2 === 0;
                return (
                  <span
                    key={idx}
                    className={`checker-cell ${isDark ? 'dark' : 'light'}`}
                  />
                );
              })}
            </div>
            <span className="archive-kicker">
              Games Archive / Personal Post-Game Review
            </span>
          </div>
        </div>

        <div className="archive-cta-group">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setSyncOpen(true)}
          >
            Sync Chess.com
          </button>
          <Link to="/log" className="btn">
            Log Manual Game
          </Link>
        </div>
      </section>

      <section className="filter-bar" aria-label="Filter games">
        <label htmlFor="search-games" className="sr-only">
          Search games by player name
        </label>
        <input
          id="search-games"
          type="search"
          className="input-field search-input"
          placeholder="Search player or opponent..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <div className="filter-tabs">
          <div className="filter-group" role="group" aria-label="Filter by source">
            {(['all', 'chesscom', 'manual'] as const).map((src) => (
              <button
                key={src}
                type="button"
                className={`filter-tab${sourceFilter === src ? ' active' : ''}`}
                onClick={() => setSourceFilter(src)}
              >
                {src === 'all' ? 'All' : src === 'chesscom' ? 'Chess.com' : 'Manual'}
              </button>
            ))}
          </div>

          <div className="filter-group" role="group" aria-label="Filter by review status">
            {(['all', 'true', 'false'] as const).map((status) => (
              <button
                key={status}
                type="button"
                className={`filter-tab${analyzedFilter === status ? ' active' : ''}`}
                onClick={() => setAnalyzedFilter(status)}
              >
                {status === 'all'
                  ? 'Any Status'
                  : status === 'true'
                    ? 'Reviewed'
                    : 'Unreviewed'}
              </button>
            ))}
          </div>
        </div>
      </section>

      {syncNotice && (
        <div
          className="banner-success"
          role="status"
          style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between', gap: 12 }}
        >
          <span>{syncNotice}</span>
          <button
            type="button"
            className="utility-btn"
            style={{ minHeight: 24, padding: 0 }}
            onClick={() => setSyncNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="banner-error" role="alert" style={{ marginTop: 16 }}>
          {error}{' '}
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            style={{ marginLeft: 8 }}
            onClick={() => void loadGames()}
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="state-panel" role="status">
          <h2>Loading archive...</h2>
          <p>Fetching your saved games...</p>
        </div>
      ) : games.length === 0 ? (
        <div className="state-panel">
          <h2>{hasFilters ? 'No matching games found' : 'Your game archive is empty'}</h2>
          <p>
            {hasFilters
              ? 'Try clearing your search or switching the source and status filters.'
              : 'Sync completed games from Chess.com or log a finished game manually to start post-game Stockfish review.'}
          </p>
          <div className="state-actions">
            {hasFilters ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setSearch('');
                  setSourceFilter('all');
                  setAnalyzedFilter('all');
                }}
              >
                Clear Filters
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setSyncOpen(true)}
                >
                  Sync Chess.com
                </button>
                <Link to="/log" className="btn">
                  Log Manual Game
                </Link>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="games-table-wrap">
          <table className="games-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Matchup</th>
                <th>Result</th>
                <th>Source</th>
                <th>Accuracy (W / B)</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {games.map((game) => (
                <tr key={game.id}>
                  <td className="font-mono" style={{ whiteSpace: 'nowrap' }}>
                    {formatDate(game.played_at)}
                  </td>
                  <td>
                    <Link
                      to={`/games/${game.id}`}
                      style={{ fontWeight: 500, display: 'inline-block' }}
                    >
                      {formatPlayer(game.white_player, game.white_rating)} vs.{' '}
                      {formatPlayer(game.black_player, game.black_rating)}
                    </Link>
                  </td>
                  <td className="font-mono">{game.result}</td>
                  <td className="font-mono">
                    {game.source === 'chesscom' ? 'Chess.com' : 'Manual'}
                  </td>
                  <td className="font-mono">
                    {game.white_accuracy !== null && game.black_accuracy !== null
                      ? `${game.white_accuracy.toFixed(1)}% / ${game.black_accuracy.toFixed(1)}%`
                      : 'Not reviewed'}
                  </td>
                  <td>
                    <div className="table-actions">
                      <Link to={`/games/${game.id}`} className="review-link">
                        Review
                      </Link>
                      <button
                        type="button"
                        className="delete-btn"
                        disabled={deletingIds.has(game.id)}
                        onClick={() => void handleDelete(game.id)}
                        aria-label={`Delete game ${game.white_player} vs ${game.black_player}`}
                      >
                        {deletingIds.has(game.id) ? '...' : 'Delete'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {hasMore && nextCursor && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
              <button
                type="button"
                className="btn"
                disabled={loadingMore}
                onClick={() => void loadGames({ append: true, cursor: nextCursor })}
              >
                {loadingMore ? 'Loading more...' : 'Load More Games'}
              </button>
            </div>
          )}
        </div>
      )}

      <SyncChessComModal
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        onSynced={handleSynced}
      />
    </main>
  );
}
