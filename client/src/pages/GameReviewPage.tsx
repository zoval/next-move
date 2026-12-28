import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Link, useParams } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import { useContainerWidth } from '../hooks/useContainerWidth';
import { useGameAnalysis } from '../hooks/useGameAnalysis';
import { useGamePlayback } from '../hooks/useGamePlayback';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { fetchGameDetail, isAbortError } from '../lib/api';
import { evalToWhiteBarPercent, formatEvalLabel } from '../lib/classification';
import {
  buildFullMoveRows,
  createEmptyClassificationCounts,
  getFenTurn,
  parseGameForReview,
} from '../components/review/constants';
import { EvalBar } from '../components/review/EvalBar';
import { GameInfoTab } from '../components/review/GameInfoTab';
import { MovesListTab } from '../components/review/MovesListTab';
import { OpeningTab } from '../components/review/OpeningTab';
import { PlayerBar } from '../components/review/PlayerBar';
import { ReviewDock } from '../components/review/ReviewDock';
import type { GameRecord, MoveAnalysisRecord } from '../types';

type ReviewTab = 'moves' | 'info' | 'openings';

const REVIEW_TABS: ReviewTab[] = ['moves', 'info', 'openings'];
const BOARD_LIGHT_SQUARE_STYLE = { backgroundColor: 'var(--board-light)' };
const BOARD_DARK_SQUARE_STYLE = { backgroundColor: 'var(--board-dark)' };

export function GameReviewPage() {
  const { id } = useParams<{ id: string }>();
  const gameId = Number(id);
  const reducedMotion = usePrefersReducedMotion();

  const [game, setGame] = useState<GameRecord | null>(null);
  const [analyses, setAnalyses] = useState<MoveAnalysisRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [activeTab, setActiveTab] = useState<ReviewTab>('moves');
  const [copiedPgn, setCopiedPgn] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const tabRefs = useRef<Record<ReviewTab, HTMLButtonElement | null>>({
    moves: null,
    info: null,
    openings: null,
  });

  const { ref: boardFrameRef, width: boardWidth } = useContainerWidth(480);

  useEffect(() => {
    document.title = game
      ? `${game.white_player} vs ${game.black_player} | Next Move`
      : 'Game Review | Next Move';
  }, [game]);

  const parsedGame = useMemo(
    () => (game ? parseGameForReview(game) : null),
    [game]
  );

  const fullMoveRows = useMemo(
    () =>
      parsedGame
        ? buildFullMoveRows(parsedGame.moves.length, parsedGame.startsWithBlack)
        : [],
    [parsedGame]
  );

  const totalPlies = parsedGame?.moves.length ?? 0;

  const {
    currentPly,
    setCurrentPly,
    isPlaying,
    goToPly,
    togglePlay,
    resetPlayback,
  } = useGamePlayback(totalPlies);

  const handleAnalysisSaved = useCallback(
    (saved: { game: GameRecord; analyses: MoveAnalysisRecord[] }) => {
      setGame(saved.game);
      setAnalyses(saved.analyses);
    },
    []
  );

  const {
    analyzing,
    progress,
    analysisError,
    setAnalysisError,
    abortAnalysis,
    handleRunAnalysis,
  } = useGameAnalysis({
    game,
    totalPlies,
    onSaved: handleAnalysisSaved,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!Number.isInteger(gameId) || gameId <= 0) {
      setGame(null);
      setAnalyses([]);
      setError('Invalid game ID.');
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setGame(null);
    setAnalyses([]);
    setLoading(true);
    setError(null);
    setAnalysisError(null);
    resetPlayback();

    fetchGameDetail(gameId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setGame(data.game);
        setAnalyses(data.analyses);
        setCurrentPly(0);
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Unable to load game.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      // Abort both the detail fetch and any active Stockfish worker on game switch or unmount.
      controller.abort();
      abortAnalysis();
    };
  }, [gameId, abortAnalysis, resetPlayback, setAnalysisError, setCurrentPly]);

  const analysisByPly = useMemo(() => {
    const map = new Map<number, MoveAnalysisRecord>();
    for (const item of analyses) {
      map.set(item.ply, item);
    }
    return map;
  }, [analyses]);

  const summaryCounts = useMemo(() => {
    const white = createEmptyClassificationCounts();
    const black = createEmptyClassificationCounts();

    for (const a of analyses) {
      if (a.side === 'w') white[a.classification] += 1;
      else black[a.classification] += 1;
    }
    return { white, black };
  }, [analyses]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const idx = REVIEW_TABS.indexOf(activeTab);
    let nextIdx = idx;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      nextIdx = (idx + 1) % REVIEW_TABS.length;
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      nextIdx = (idx - 1 + REVIEW_TABS.length) % REVIEW_TABS.length;
    } else if (event.key === "Home") {
      event.preventDefault();
      nextIdx = 0;
    } else if (event.key === "End") {
      event.preventDefault();
      nextIdx = REVIEW_TABS.length - 1;
    } else {
      return;
    }
    const nextTab = REVIEW_TABS[nextIdx];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const handleCopyPgn = async () => {
    if (!game) return;
    try {
      await navigator.clipboard.writeText(game.pgn);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopiedPgn(true);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPgn(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setAnalysisError('Clipboard access was blocked by the browser.');
    }
  };

  const handleExportPgn = () => {
    if (!game) return;
    const blob = new Blob([game.pgn], {
      type: 'application/x-chess-pgn;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const white = game.white_player.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
    const black = game.black_player.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
    link.download = `next-move-${white}-vs-${black}-${game.id}.pgn`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const whiteClockRemaining = parsedGame?.whiteClockAtPly[currentPly] ?? null;
  const blackClockRemaining = parsedGame?.blackClockAtPly[currentPly] ?? null;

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
      <main id="main-content" className="page-shell" tabIndex={-1}>
        <div className="state-panel" role="status">
          <h1>Loading game review...</h1>
          <p>Reading PGN and stored Stockfish evaluations.</p>
        </div>
      </main>
    );
  }

  if (error || !game || !parsedGame) {
    return (
      <main id="main-content" className="page-shell" tabIndex={-1}>
        <div className="state-panel" role="alert">
          <h1>Unable to open game</h1>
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

  const sideToMove = getFenTurn(parsedGame.fens[currentPly]);
  const whitePlayerProps = {
    name: game.white_player,
    rating: game.white_rating,
    clock: whiteClockRemaining,
    active: sideToMove === 'w' && currentPly < totalPlies,
  };
  const blackPlayerProps = {
    name: game.black_player,
    rating: game.black_rating,
    clock: blackClockRemaining,
    active: sideToMove === 'b' && currentPly < totalPlies,
  };
  const topPlayer = orientation === 'white' ? blackPlayerProps : whitePlayerProps;
  const bottomPlayer = orientation === 'white' ? whitePlayerProps : blackPlayerProps;

  const isReviewed = analyses.length > 0;

  return (
    <main id="main-content" className="workspace-grid" tabIndex={-1}>
      <h1 className="sr-only">
        {game.white_player} vs {game.black_player} Post-Game Review
      </h1>
      <section className="board-column" aria-label="Post-game replay board">
        <div className="board-stage">
          <PlayerBar {...topPlayer} showClock={parsedGame.clocks.hasClocks} />

          <div className="board-with-eval">
            <EvalBar
              orientation={orientation}
              whiteBarPercent={whiteBarPercent}
              evalLabel={evalLabel}
              isReviewed={isReviewed}
              whiteAdvantage={whiteAdvantage}
            />

            <div className="board-frame" ref={boardFrameRef}>
              <Chessboard
                id="post-game-review-board"
                boardWidth={Math.max(220, boardWidth - 2)}
                position={parsedGame.fens[currentPly] ?? parsedGame.fens[0]}
                boardOrientation={orientation}
                arePiecesDraggable={false}
                customLightSquareStyle={BOARD_LIGHT_SQUARE_STYLE}
                customDarkSquareStyle={BOARD_DARK_SQUARE_STYLE}
                customSquareStyles={lastMoveStyles}
                animationDuration={reducedMotion ? 0 : 140}
              />
            </div>
          </div>

          <PlayerBar {...bottomPlayer} showClock={parsedGame.clocks.hasClocks} />
        </div>
      </section>

      <section className="panel-column" aria-label="Game review panel">
        <div className="panel-tabs" role="tablist" aria-label="Review sections">
          {REVIEW_TABS.map((tab) => (
            <button
              key={tab}
              ref={(el) => {
                tabRefs.current[tab] = el;
              }}
              type="button"
              role="tab"
              id={`review-tab-${tab}`}
              aria-selected={activeTab === tab}
              aria-controls={`review-panel-${tab}`}
              tabIndex={activeTab === tab ? 0 : -1}
              className={`panel-tab${activeTab === tab ? ' active' : ''}`}
              onClick={() => setActiveTab(tab)}
              onKeyDown={handleTabKeyDown}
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

        <div
          id={`review-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`review-tab-${activeTab}`}
          className="panel-scroll"
        >
          {activeTab === 'moves' && (
            <MovesListTab
              fullMoveRows={fullMoveRows}
              moves={parsedGame.moves}
              analysisByPly={analysisByPly}
              clocks={parsedGame.clocks}
              currentPly={currentPly}
              onSelectPly={goToPly}
            />
          )}

          {activeTab === 'info' && (
            <GameInfoTab
              game={game}
              isReviewed={isReviewed}
              summaryCounts={summaryCounts}
            />
          )}

          {activeTab === 'openings' && (
            <OpeningTab
              opening={parsedGame.opening}
              moves={parsedGame.moves}
              totalPlies={totalPlies}
            />
          )}
        </div>

        <ReviewDock
          game={game}
          isReviewed={isReviewed}
          totalGreat={summaryCounts.white.great + summaryCounts.black.great}
          totalBest={summaryCounts.white.best + summaryCounts.black.best}
          totalExcellent={summaryCounts.white.excellent + summaryCounts.black.excellent}
          analyzing={analyzing}
          progress={progress}
          analysisError={analysisError}
          onRunAnalysis={() => void handleRunAnalysis()}
          onCancelAnalysis={abortAnalysis}
          currentPly={currentPly}
          totalPlies={totalPlies}
          isPlaying={isPlaying}
          onGoToPly={goToPly}
          onTogglePlay={togglePlay}
          copiedPgn={copiedPgn}
          onCopyPgn={() => void handleCopyPgn()}
          onExportPgn={handleExportPgn}
          onFlipBoard={() =>
            setOrientation((o) => (o === 'white' ? 'black' : 'white'))
          }
          onReset={resetPlayback}
        />
      </section>
    </main>
  );
}
