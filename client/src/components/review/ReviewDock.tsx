import type { AnalysisProgress } from '../../lib/analyzer';
import type { GameRecord } from '../../types';
import { formatAccuracy } from './constants';

interface ReviewDockProps {
  game: GameRecord;
  isReviewed: boolean;
  totalGreat: number;
  totalBest: number;
  totalExcellent: number;
  analyzing: boolean;
  progress: AnalysisProgress | null;
  analysisError: string | null;
  onRunAnalysis: () => void;
  onCancelAnalysis: () => void;
  currentPly: number;
  totalPlies: number;
  isPlaying: boolean;
  onGoToPly: (ply: number) => void;
  onTogglePlay: () => void;
  copiedPgn: boolean;
  onCopyPgn: () => void;
  onExportPgn: () => void;
  onFlipBoard: () => void;
  onReset: () => void;
}

export function ReviewDock({
  game,
  isReviewed,
  totalGreat,
  totalBest,
  totalExcellent,
  analyzing,
  progress,
  analysisError,
  onRunAnalysis,
  onCancelAnalysis,
  currentPly,
  totalPlies,
  isPlaying,
  onGoToPly,
  onTogglePlay,
  copiedPgn,
  onCopyPgn,
  onExportPgn,
  onFlipBoard,
  onReset,
}: ReviewDockProps) {
  return (
    <div className="review-dock">
      {analysisError && (
        <div className="banner-error banner-flush" role="alert">
          {analysisError}
        </div>
      )}

      {analyzing && progress ? (
        <div className="progress-box">
          <div className="progress-head">
            <span>
              Analyzing ply {progress.currentPly} of {progress.totalPlies}
              {progress.san ? ` (${progress.san})` : ''}
            </span>
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={onCancelAnalysis}
            >
              Cancel
            </button>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label="Stockfish analysis progress"
            aria-valuemin={0}
            aria-valuemax={Math.max(1, progress.totalPlies)}
            aria-valuenow={progress.currentPly}
          >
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
                  {formatAccuracy(game.white_accuracy)} / {formatAccuracy(game.black_accuracy)}
                </strong>
              </>
            ) : (
              <span className="summary-muted">
                Completed game ready for Stockfish WASM post-game review
              </span>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={onRunAnalysis}
          >
            {isReviewed ? 'Re-run Game Review' : 'Game Review'}
          </button>
        </>
      )}

      <div className="transport-bar" role="group" aria-label="Move playback controls">
        <button
          type="button"
          className="transport-btn"
          onClick={() => onGoToPly(0)}
          disabled={currentPly === 0}
          aria-label="First move"
        >
          |&lt;
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={() => onGoToPly(currentPly - 1)}
          disabled={currentPly === 0}
          aria-label="Previous move"
        >
          &lt;
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={onTogglePlay}
          disabled={totalPlies === 0}
          aria-label={isPlaying ? 'Pause playback' : 'Auto-play moves'}
        >
          {isPlaying ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={() => onGoToPly(currentPly + 1)}
          disabled={currentPly >= totalPlies}
          aria-label="Next move"
        >
          &gt;
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={() => onGoToPly(totalPlies)}
          disabled={currentPly >= totalPlies}
          aria-label="Last move"
        >
          &gt;|
        </button>
      </div>

      <div className="utility-row">
        <button type="button" className="utility-btn" onClick={onCopyPgn}>
          {copiedPgn ? 'Copied PGN' : 'Copy PGN'}
        </button>
        <button type="button" className="utility-btn" onClick={onExportPgn}>
          Export PGN
        </button>
        <button type="button" className="utility-btn" onClick={onFlipBoard}>
          Flip Board
        </button>
        <button type="button" className="utility-btn" onClick={onReset}>
          Reset
        </button>
      </div>
    </div>
  );
}
