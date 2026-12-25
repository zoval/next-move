import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { useContainerWidth } from '../hooks/useContainerWidth';
import { fetchGameDetail, isAbortError, persistGameAnalysis } from '../lib/api';
import { runPostGameAnalysis, type AnalysisProgress } from '../lib/analyzer';
import {
  evalToWhiteBarPercent,
  formatEvalLabel,
} from '../lib/classification';
import {
  formatClockRemaining,
  formatMoveDuration,
  parsePgnClocks,
} from '../lib/pgnClockParser';
import { detectOpening } from '../lib/openings';
import type {
  GameRecord,
  MoveAnalysisRecord,
  MoveClassification,
} from '../types';

const CLASSIFICATION_ORDER: MoveClassification[] = [
  'book',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

const CLASSIFICATION_LABELS: Record<MoveClassification, string> = {
  book: 'Book',
  great: 'Great',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  return clean.slice(0, 2).toUpperCase();
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      (host === 'chess.com' || host.endsWith('.chess.com'))
    );
  } catch {
    return false;
  }
}

export function GameReviewPage() {
  const { id } = useParams<{ id: string }>();
  const gameId = Number(id);

  const [game, setGame] = useState<GameRecord | null>(null);
  const [analyses, setAnalyses] = useState<MoveAnalysisRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentPly, setCurrentPly] = useState(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [activeTab, setActiveTab] = useState<'moves' | 'info' | 'openings'>('moves');
  const [isPlaying, setIsPlaying] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [copiedPgn, setCopiedPgn] = useState(false);

  const { ref: boardFrameRef, width: boardWidth } = useContainerWidth(480);

  const abortRef = useRef<AbortController | null>(null);
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!Number.isInteger(gameId) || gameId <= 0) {
      setError('Invalid game ID.');
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setAnalysisError(null);
    setIsPlaying(false);

    fetchGameDetail(gameId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setGame(data.game);
        setAnalyses(data.analyses);
        setCurrentPly(0);
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load game.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      abortRef.current?.abort();
    };
  }, [gameId]);

  const parsedGame = useMemo(() => {
    if (!game) return null;
    const chess = new Chess();
    try {
      chess.loadPgn(game.pgn);
    } catch {
      return null;
    }

    const verboseMoves = chess.history({ verbose: true });
    const startFen = verboseMoves[0]?.before ?? (chess.header().FEN || new Chess().fen());
    const fens: string[] = [startFen];
    for (const m of verboseMoves) {
      fens.push(m.after);
    }

    const sanList = verboseMoves.map((m) => m.san);
    const opening = detectOpening(sanList);
    const clocks = parsePgnClocks(game.pgn, verboseMoves.length, game.time_control);

    const whiteClockAtPly: (number | null)[] = new Array(verboseMoves.length + 1).fill(null);
    const blackClockAtPly: (number | null)[] = new Array(verboseMoves.length + 1).fill(null);
    if (clocks.hasClocks) {
      let whiteRem = clocks.initialSeconds;
      let blackRem = clocks.initialSeconds;
      whiteClockAtPly[0] = whiteRem;
      blackClockAtPly[0] = blackRem;
      for (let i = 0; i < verboseMoves.length; i++) {
        const info = clocks.perPly[i];
        if (info && info.remainingSeconds !== null) {
          if (i % 2 === 0) whiteRem = info.remainingSeconds;
          else blackRem = info.remainingSeconds;
        }
        whiteClockAtPly[i + 1] = whiteRem;
        blackClockAtPly[i + 1] = blackRem;
      }
    }

    return {
      moves: verboseMoves,
      fens,
      opening,
      clocks,
      whiteClockAtPly,
      blackClockAtPly,
    };
  }, [game]);

  const fullMoveRows = useMemo(() => {
    if (!parsedGame) return [];
    const rows: {
      moveNum: number;
      whitePly: number;
      blackPly: number | null;
    }[] = [];
    for (let i = 0; i < parsedGame.moves.length; i += 2) {
      rows.push({
        moveNum: Math.floor(i / 2) + 1,
        whitePly: i + 1,
        blackPly: i + 1 < parsedGame.moves.length ? i + 2 : null,
      });
    }
    return rows;
  }, [parsedGame]);

  const totalPlies = parsedGame?.moves.length ?? 0;

  const analysisByPly = useMemo(() => {
    const map = new Map<number, MoveAnalysisRecord>();
    for (const item of analyses) {
      map.set(item.ply, item);
    }
    return map;
  }, [analyses]);

  const summaryCounts = useMemo(() => {
    const white: Record<MoveClassification, number> = {
      book: 0,
      great: 0,
      best: 0,
      excellent: 0,
      good: 0,
      inaccuracy: 0,
      mistake: 0,
      blunder: 0,
    };
    const black: Record<MoveClassification, number> = { ...white };

    for (const a of analyses) {
      if (a.side === 'w') white[a.classification] += 1;
      else black[a.classification] += 1;
    }
    return { white, black };
  }, [analyses]);

  // Auto-play timer
  useEffect(() => {
    if (!isPlaying) return;
    if (currentPly >= totalPlies) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setCurrentPly((prev) => {
        if (prev >= totalPlies) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [isPlaying, currentPly, totalPlies]);

  // Keyboard navigation (ArrowLeft, ArrowRight, Home, End, Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly((p) => Math.min(totalPlies, p + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly(totalPlies);
      } else if (e.key === ' ' && totalPlies > 0) {
        e.preventDefault();
        setIsPlaying((playing) => {
          if (!playing && currentPly >= totalPlies) {
            setCurrentPly(0);
          }
          return !playing;
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalPlies, currentPly]);

  // Keep active move visible in the scrollable scoresheet
  useEffect(() => {
    activeMoveRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentPly]);

  const handleRunAnalysis = useCallback(async () => {
    if (!game || analyzing) return;
    setAnalysisError(null);
    setAnalyzing(true);
    setProgress({ currentPly: 0, totalPlies, san: '' });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const output = await runPostGameAnalysis({
        pgn: game.pgn,
        depth: 12,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      const saved = await persistGameAnalysis(game.id, output, controller.signal);
      if (controller.signal.aborted) return;
      setGame(saved.game);
      setAnalyses(saved.analyses);
    } catch (err) {
      if (!isAbortError(err) && !controller.signal.aborted) {
        setAnalysisError(
          err instanceof Error ? err.message : 'Stockfish post-game analysis failed.'
        );
      }
    } finally {
      if (abortRef.current === controller) {
        setAnalyzing(false);
        setProgress(null);
        abortRef.current = null;
      }
    }
  }, [game, analyzing, totalPlies]);

  const handleCancelAnalysis = () => {
    abortRef.current?.abort();
  };

  const handleCopyPgn = async () => {
    if (!game) return;
    try {
      await navigator.clipboard.writeText(game.pgn);
      setCopiedPgn(true);
      window.setTimeout(() => setCopiedPgn(false), 1800);
    } catch {
      setAnalysisError('Clipboard access was blocked by the browser.');
    }
  };

  const handleExportPgn = () => {
    if (!game) return;
    const blob = new Blob([game.pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const white = game.white_player.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const black = game.black_player.replace(/[^a-zA-Z0-9_-]+/g, '_');
    link.download = `next-move-${white}-vs-${black}-${game.id}.pgn`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // O(1) lookup of precomputed remaining clocks for White and Black at currentPly
  const whiteClockRemaining = parsedGame?.whiteClockAtPly[currentPly] ?? null;
  const blackClockRemaining = parsedGame?.blackClockAtPly[currentPly] ?? null;

  // Compute post-game Eval Bar values for currentPly (strictly from saved post-game analysis)
  const currentEval = useMemo(() => {
    if (analyses.length === 0 || currentPly === 0) {
      return { cp: 0 as number | null, mate: null as number | null };
    }
    const item = analysisByPly.get(currentPly);
    if (!item) return { cp: 0 as number | null, mate: null as number | null };
    return { cp: item.eval_cp, mate: item.eval_mate };
  }, [analyses.length, analysisByPly, currentPly]);

  const whiteBarPercent = evalToWhiteBarPercent(currentEval.cp, currentEval.mate);
  const evalLabel =
    analyses.length === 0 ? '0.0' : formatEvalLabel(currentEval.cp, currentEval.mate);
  const whiteAdvantage = whiteBarPercent >= 50;

  // Highlight last played move squares
  const lastMoveStyles = useMemo(() => {
    if (!parsedGame || currentPly === 0) return {};
    const m = parsedGame.moves[currentPly - 1];
    if (!m) return {};
    return {
      [m.from]: { backgroundColor: 'var(--board-highlight)' },
      [m.to]: { backgroundColor: 'var(--board-highlight)' },
    };
  }, [parsedGame, currentPly]);

  if (loading) {
    return (
      <main className="page-shell">
        <div className="state-panel" role="status">
          <h2>Loading game review...</h2>
          <p>Reading PGN and stored Stockfish evaluations.</p>
        </div>
      </main>
    );
  }

  if (error || !game || !parsedGame) {
    return (
      <main className="page-shell">
        <div className="state-panel" role="alert">
          <h2>Unable to open game</h2>
          <p>{error ?? 'This game could not be parsed.'}</p>
          <div className="state-actions">
            <Link to="/" className="btn btn-primary">
              Back to Games Archive
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const topPlayer =
    orientation === 'white'
      ? {
          name: game.black_player,
          rating: game.black_rating,
          clock: blackClockRemaining,
          active: currentPly > 0 && currentPly % 2 === 1,
        }
      : {
          name: game.white_player,
          rating: game.white_rating,
          clock: whiteClockRemaining,
          active: currentPly % 2 === 0 && currentPly < totalPlies,
        };

  const bottomPlayer =
    orientation === 'white'
      ? {
          name: game.white_player,
          rating: game.white_rating,
          clock: whiteClockRemaining,
          active: currentPly % 2 === 0 && currentPly < totalPlies,
        }
      : {
          name: game.black_player,
          rating: game.black_rating,
          clock: blackClockRemaining,
          active: currentPly > 0 && currentPly % 2 === 1,
        };

  const totalGreat = summaryCounts.white.great + summaryCounts.black.great;
  const totalBest = summaryCounts.white.best + summaryCounts.black.best;
  const totalExcellent = summaryCounts.white.excellent + summaryCounts.black.excellent;
  const isReviewed = analyses.length > 0;

  return (
    <main className="workspace-grid">
      {/* Left Column: Player Clock Bars + Post-Game Eval Bar + Replay Board */}
      <section className="board-column" aria-label="Post-game replay board">
        <div className="board-stage">
          <div className="player-bar">
            <div className="player-identity">
              <span className="player-avatar" aria-hidden="true">
                {getInitials(topPlayer.name)}
              </span>
              <span className="player-name">{topPlayer.name}</span>
              {topPlayer.rating && (
                <span className="player-rating">({topPlayer.rating})</span>
              )}
            </div>
            {parsedGame.clocks.hasClocks && (
              <div
                className={`player-clock${topPlayer.active ? ' active-turn' : ''}`}
                aria-label={`${topPlayer.name} remaining clock`}
              >
                {formatClockRemaining(topPlayer.clock)}
              </div>
            )}
          </div>

          <div className="board-with-eval">
            {/* Post-Game Evaluation Bar (completed games only) */}
            <div
              className={`eval-bar${orientation === 'black' ? ' flipped' : ''}`}
              role="meter"
              aria-label="Post-game Stockfish evaluation"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(whiteBarPercent)}
              aria-valuetext={isReviewed ? `Evaluation ${evalLabel}` : 'Not yet reviewed'}
              title={
                isReviewed
                  ? `Post-game eval: ${evalLabel}`
                  : 'Run Game Review to populate post-game evaluation bar'
              }
            >
              <div
                className="eval-bar-white"
                style={{ height: `${whiteBarPercent}%` }}
              />
              <span
                className={`eval-bar-label ${
                  (whiteAdvantage && orientation === 'white') ||
                  (!whiteAdvantage && orientation === 'black')
                    ? 'bottom'
                    : 'top'
                }`}
                style={{
                  color: whiteAdvantage
                    ? 'var(--eval-text-on-white)'
                    : 'var(--eval-text-on-black)',
                }}
              >
                {evalLabel}
              </span>
            </div>

            <div className="board-frame" ref={boardFrameRef}>
              <Chessboard
                id="post-game-review-board"
                boardWidth={Math.max(220, boardWidth - 2)}
                position={parsedGame.fens[currentPly] ?? parsedGame.fens[0]}
                boardOrientation={orientation}
                arePiecesDraggable={false}
                customLightSquareStyle={{ backgroundColor: 'var(--board-light)' }}
                customDarkSquareStyle={{ backgroundColor: 'var(--board-dark)' }}
                customSquareStyles={lastMoveStyles}
                animationDuration={140}
              />
            </div>
          </div>

          <div className="player-bar">
            <div className="player-identity">
              <span className="player-avatar" aria-hidden="true">
                {getInitials(bottomPlayer.name)}
              </span>
              <span className="player-name">{bottomPlayer.name}</span>
              {bottomPlayer.rating && (
                <span className="player-rating">({bottomPlayer.rating})</span>
              )}
            </div>
            {parsedGame.clocks.hasClocks && (
              <div
                className={`player-clock${bottomPlayer.active ? ' active-turn' : ''}`}
                aria-label={`${bottomPlayer.name} remaining clock`}
              >
                {formatClockRemaining(bottomPlayer.clock)}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Right Column: Chess.com-style Tabbed Review Panel */}
      <aside className="panel-column" aria-label="Game review panel">
        <div className="panel-tabs" role="tablist" aria-label="Review sections">
          {(['moves', 'info', 'openings'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              className={`panel-tab${activeTab === tab ? ' active' : ''}`}
              onClick={() => setActiveTab(tab)}
            >
              {tab === 'moves' ? 'Moves' : tab === 'info' ? 'Info' : 'Openings'}
            </button>
          ))}
        </div>

        <div className="panel-subheader">
          <span className="opening-banner-name" title={parsedGame.opening.name}>
            {parsedGame.opening.name}
          </span>
          <span className="engine-badge">Stockfish WASM · Post-Game</span>
        </div>

        <div className="panel-scroll">
          {activeTab === 'moves' && (
            <div className="move-list" role="region" aria-label="Move list">
              {fullMoveRows.map((row) => {
                const whiteMove = parsedGame.moves[row.whitePly - 1];
                const blackMove = row.blackPly
                  ? parsedGame.moves[row.blackPly - 1]
                  : null;

                const whiteAnalysis = analysisByPly.get(row.whitePly);
                const blackAnalysis = row.blackPly
                  ? analysisByPly.get(row.blackPly)
                  : undefined;

                const whiteClock = parsedGame.clocks.perPly[row.whitePly - 1];
                const blackClock = row.blackPly
                  ? parsedGame.clocks.perPly[row.blackPly - 1]
                  : undefined;

                const maxSpent = parsedGame.clocks.maxSpentSeconds;
                const whiteWidthPct =
                  whiteClock?.spentSeconds !== null &&
                  whiteClock?.spentSeconds !== undefined
                    ? Math.max(4, Math.min(100, (whiteClock.spentSeconds / maxSpent) * 100))
                    : 0;
                const blackWidthPct =
                  blackClock?.spentSeconds !== null &&
                  blackClock?.spentSeconds !== undefined
                    ? Math.max(4, Math.min(100, (blackClock.spentSeconds / maxSpent) * 100))
                    : 0;

                return (
                  <div
                    key={row.moveNum}
                    className={`move-row${parsedGame.clocks.hasClocks ? '' : ' no-clocks'}`}
                  >
                    <span className="move-num">{row.moveNum}.</span>

                    <button
                      ref={currentPly === row.whitePly ? activeMoveRef : null}
                      type="button"
                      className={`move-cell-btn${
                        currentPly === row.whitePly ? ' active' : ''
                      }`}
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentPly(row.whitePly);
                      }}
                      title={
                        whiteAnalysis
                          ? `${whiteMove.san}: ${CLASSIFICATION_LABELS[whiteAnalysis.classification]} (${whiteAnalysis.accuracy.toFixed(1)}%)`
                          : whiteMove.san
                      }
                    >
                      {whiteAnalysis && (
                        <span
                          className={`cls-marker bg-cls-${whiteAnalysis.classification}`}
                          aria-hidden="true"
                        />
                      )}
                      <span>{whiteMove.san}</span>
                      {whiteAnalysis &&
                        ['great', 'inaccuracy', 'mistake', 'blunder'].includes(
                          whiteAnalysis.classification
                        ) && (
                          <span
                            className={`cls-tag-text cls-${whiteAnalysis.classification}`}
                          >
                            {CLASSIFICATION_LABELS[whiteAnalysis.classification]}
                          </span>
                        )}
                    </button>

                    {blackMove && row.blackPly ? (
                      <button
                        ref={currentPly === row.blackPly ? activeMoveRef : null}
                        type="button"
                        className={`move-cell-btn${
                          currentPly === row.blackPly ? ' active' : ''
                        }`}
                        onClick={() => {
                          setIsPlaying(false);
                          setCurrentPly(row.blackPly!);
                        }}
                        title={
                          blackAnalysis
                            ? `${blackMove.san}: ${CLASSIFICATION_LABELS[blackAnalysis.classification]} (${blackAnalysis.accuracy.toFixed(1)}%)`
                            : blackMove.san
                        }
                      >
                        {blackAnalysis && (
                          <span
                            className={`cls-marker bg-cls-${blackAnalysis.classification}`}
                            aria-hidden="true"
                          />
                        )}
                        <span>{blackMove.san}</span>
                        {blackAnalysis &&
                          ['great', 'inaccuracy', 'mistake', 'blunder'].includes(
                            blackAnalysis.classification
                          ) && (
                            <span
                              className={`cls-tag-text cls-${blackAnalysis.classification}`}
                            >
                              {CLASSIFICATION_LABELS[blackAnalysis.classification]}
                            </span>
                          )}
                      </button>
                    ) : (
                      <span />
                    )}

                    {/* Time-to-Move Stack for BOTH White (top) and Black (bottom) */}
                    {parsedGame.clocks.hasClocks && (
                      <div
                        className="dual-time-stack"
                        aria-label={`Move ${row.moveNum} thinking times`}
                      >
                        <div className="time-bar-row">
                          <div className="time-bar-track" aria-hidden="true">
                            <div
                              className="time-bar-fill-white"
                              style={{ width: `${whiteWidthPct}%` }}
                            />
                          </div>
                          <span className="time-bar-label">
                            {formatMoveDuration(whiteClock?.spentSeconds ?? null)}
                          </span>
                        </div>
                        {row.blackPly && (
                          <div className="time-bar-row">
                            <div className="time-bar-track" aria-hidden="true">
                              <div
                                className="time-bar-fill-black"
                                style={{ width: `${blackWidthPct}%` }}
                              />
                            </div>
                            <span className="time-bar-label">
                              {formatMoveDuration(blackClock?.spentSeconds ?? null)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'info' && (
            <div className="tab-content-pad">
              <div className="accuracy-pair">
                <div className="accuracy-box">
                  <div className="accuracy-label">White Accuracy</div>
                  <div className="accuracy-value">
                    {game.white_accuracy !== null
                      ? `${game.white_accuracy.toFixed(1)}%`
                      : '--'}
                  </div>
                </div>
                <div className="accuracy-box">
                  <div className="accuracy-label">Black Accuracy</div>
                  <div className="accuracy-value">
                    {game.black_accuracy !== null
                      ? `${game.black_accuracy.toFixed(1)}%`
                      : '--'}
                  </div>
                </div>
              </div>

              {isReviewed ? (
                <table className="breakdown-table">
                  <thead>
                    <tr>
                      <th>Classification</th>
                      <th className="num">White</th>
                      <th className="num">Black</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CLASSIFICATION_ORDER.map((cls) => (
                      <tr key={cls}>
                        <td>
                          <span
                            className={`cls-marker bg-cls-${cls}`}
                            style={{ marginRight: 8 }}
                            aria-hidden="true"
                          />
                          {CLASSIFICATION_LABELS[cls]}
                        </td>
                        <td className="num">{summaryCounts.white[cls]}</td>
                        <td className="num">{summaryCounts.black[cls]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
                  Run Game Review below to calculate player accuracy and move
                  classifications.
                </p>
              )}

              <div className="meta-list">
                <div className="meta-item">
                  <span className="meta-key">Result</span>
                  <span className="font-mono">{game.result}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-key">Date</span>
                  <span className="font-mono">{game.played_at.slice(0, 10)}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-key">Source</span>
                  <span className="font-mono">
                    {game.source === 'chesscom' ? 'Chess.com' : 'Manual'}
                  </span>
                </div>
                {game.time_control && (
                  <div className="meta-item">
                    <span className="meta-key">Time Control</span>
                    <span className="font-mono">{game.time_control}</span>
                  </div>
                )}
                {game.external_url && isSafeHttpsUrl(game.external_url) && (
                  <div className="meta-item">
                    <span className="meta-key">Original Game</span>
                    <a
                      href={game.external_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ textDecoration: 'underline' }}
                    >
                      Open on Chess.com
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'openings' && (
            <div className="tab-content-pad">
              <div>
                <div className="accuracy-label">Detected Opening</div>
                <h2
                  className="font-serif"
                  style={{
                    margin: '6px 0 4px',
                    fontSize: 26,
                    fontWeight: 500,
                    color: 'var(--ink-accent)',
                  }}
                >
                  {parsedGame.opening.name}
                </h2>
                <div className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  ECO: {parsedGame.opening.eco} · Book plies matched:{' '}
                  {parsedGame.opening.bookPlies}
                </div>
              </div>

              <div className="meta-list">
                <div className="meta-item">
                  <span className="meta-key">Book Sequence</span>
                  <span className="font-mono">
                    {parsedGame.opening.bookPlies > 0
                      ? parsedGame.moves
                          .slice(0, parsedGame.opening.bookPlies)
                          .map((m) => m.san)
                          .join(' ')
                      : 'No book moves matched'}
                  </span>
                </div>
                <div className="meta-item">
                  <span className="meta-key">Left Theory</span>
                  <span className="font-mono">
                    {parsedGame.opening.bookPlies < totalPlies
                      ? `Move ${Math.floor(parsedGame.opening.bookPlies / 2) + 1} (${
                          parsedGame.moves[parsedGame.opening.bookPlies]?.san ?? ''
                        })`
                      : 'Stayed in book'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Bottom Dock */}
        <div className="review-dock">
          {analysisError && (
            <div className="banner-error" role="alert" style={{ marginBottom: 0 }}>
              {analysisError}
            </div>
          )}

          {analyzing && progress ? (
            <div className="progress-box" role="status" aria-live="polite">
              <div className="progress-head">
                <span>
                  Analyzing ply {progress.currentPly} of {progress.totalPlies}
                  {progress.san ? ` (${progress.san})` : ''}
                </span>
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  onClick={handleCancelAnalysis}
                >
                  Cancel
                </button>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${Math.round(
                      (progress.currentPly / Math.max(1, progress.totalPlies)) * 100
                    )}%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="summary-strip">
                {isReviewed ? (
                  <>
                    <span className="cls-great">{totalGreat} Great</span>
                    <span>·</span>
                    <span className="cls-best">{totalBest} Best</span>
                    <span>·</span>
                    <span className="cls-excellent">{totalExcellent} Excellent</span>
                    <span>·</span>
                    <strong>
                      {game.white_accuracy?.toFixed(1)}% / {game.black_accuracy?.toFixed(1)}%
                    </strong>
                  </>
                ) : (
                  <span style={{ color: 'var(--ink-muted)' }}>
                    Completed game ready for Stockfish WASM post-game review
                  </span>
                )}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => void handleRunAnalysis()}
              >
                {isReviewed ? 'Re-run Game Review' : 'Game Review'}
              </button>
            </>
          )}

          <div className="transport-bar" role="group" aria-label="Move playback controls">
            <button
              type="button"
              className="transport-btn"
              onClick={() => {
                setIsPlaying(false);
                setCurrentPly(0);
              }}
              disabled={currentPly === 0}
              aria-label="First move"
            >
              |&lt;
            </button>
            <button
              type="button"
              className="transport-btn"
              onClick={() => {
                setIsPlaying(false);
                setCurrentPly((p) => Math.max(0, p - 1));
              }}
              disabled={currentPly === 0}
              aria-label="Previous move"
            >
              &lt;
            </button>
            <button
              type="button"
              className="transport-btn"
              onClick={() => {
                if (!isPlaying && currentPly >= totalPlies) setCurrentPly(0);
                setIsPlaying((p) => !p);
              }}
              disabled={totalPlies === 0}
              aria-label={isPlaying ? 'Pause playback' : 'Auto-play moves'}
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className="transport-btn"
              onClick={() => {
                setIsPlaying(false);
                setCurrentPly((p) => Math.min(totalPlies, p + 1));
              }}
              disabled={currentPly >= totalPlies}
              aria-label="Next move"
            >
              &gt;
            </button>
            <button
              type="button"
              className="transport-btn"
              onClick={() => {
                setIsPlaying(false);
                setCurrentPly(totalPlies);
              }}
              disabled={currentPly >= totalPlies}
              aria-label="Last move"
            >
              &gt;|
            </button>
          </div>

          <div className="utility-row">
            <button type="button" className="utility-btn" onClick={() => void handleCopyPgn()}>
              {copiedPgn ? 'Copied PGN' : 'Copy PGN'}
            </button>
            <button type="button" className="utility-btn" onClick={handleExportPgn}>
              Export PGN
            </button>
            <button
              type="button"
              className="utility-btn"
              onClick={() =>
                setOrientation((o) => (o === 'white' ? 'black' : 'white'))
              }
            >
              Flip Board
            </button>
            <button
              type="button"
              className="utility-btn"
              onClick={() => {
                setIsPlaying(false);
                setCurrentPly(0);
              }}
            >
              Reset
            </button>
          </div>
        </div>
      </aside>
    </main>
  );
}
