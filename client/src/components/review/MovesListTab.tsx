import { useEffect, useRef } from 'react';
import type { Move } from 'chess.js';
import { formatMoveDuration, type parsePgnClocks } from '../../lib/pgnClockParser';
import type { MoveAnalysisRecord, MoveClassification } from '../../types';
import { CLASSIFICATION_LABELS, type FullMoveRow } from './constants';

const TAGGED_CLASSIFICATIONS = new Set<MoveClassification>([
  'great',
  'inaccuracy',
  'mistake',
  'blunder',
]);

interface MovesListTabProps {
  fullMoveRows: FullMoveRow[];
  moves: Move[];
  analysisByPly: Map<number, MoveAnalysisRecord>;
  clocks: ReturnType<typeof parsePgnClocks>;
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

export function MovesListTab({
  fullMoveRows,
  moves,
  analysisByPly,
  clocks,
  currentPly,
  onSelectPly,
}: MovesListTabProps) {
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  // Keep active move visible in the scrollable scoresheet
  useEffect(() => {
    activeMoveRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentPly]);

  return (
    <div className="move-list" role="region" aria-label="Move list">
      {fullMoveRows.map((row) => {
        const whiteMove = row.whitePly !== null ? moves[row.whitePly - 1] : null;
        const blackMove = row.blackPly !== null ? moves[row.blackPly - 1] : null;

        const whiteAnalysis =
          row.whitePly !== null ? analysisByPly.get(row.whitePly) : undefined;
        const blackAnalysis =
          row.blackPly !== null ? analysisByPly.get(row.blackPly) : undefined;

        const whiteClock =
          row.whitePly !== null ? clocks.perPly[row.whitePly - 1] : undefined;
        const blackClock =
          row.blackPly !== null ? clocks.perPly[row.blackPly - 1] : undefined;

        const maxSpent = clocks.maxSpentSeconds;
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
            className={`move-row${clocks.hasClocks ? '' : ' no-clocks'}`}
          >
            <span className="move-num">{row.moveNum}.</span>

            {whiteMove && row.whitePly !== null ? (
              <button
                ref={currentPly === row.whitePly ? activeMoveRef : null}
                type="button"
                aria-current={currentPly === row.whitePly ? 'step' : undefined}
                className={`move-cell-btn${
                  currentPly === row.whitePly ? ' active' : ''
                }`}
                onClick={() => onSelectPly(row.whitePly!)}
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
                  TAGGED_CLASSIFICATIONS.has(whiteAnalysis.classification) && (
                    <span
                      className={`cls-tag-text cls-${whiteAnalysis.classification}`}
                    >
                      {CLASSIFICATION_LABELS[whiteAnalysis.classification]}
                    </span>
                  )}
              </button>
            ) : (
              <span />
            )}

            {blackMove && row.blackPly !== null ? (
              <button
                ref={currentPly === row.blackPly ? activeMoveRef : null}
                type="button"
                aria-current={currentPly === row.blackPly ? 'step' : undefined}
                className={`move-cell-btn${
                  currentPly === row.blackPly ? ' active' : ''
                }`}
                onClick={() => onSelectPly(row.blackPly!)}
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
                  TAGGED_CLASSIFICATIONS.has(blackAnalysis.classification) && (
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
            {clocks.hasClocks && (
              <div
                className="dual-time-stack"
                role="group"
                aria-label={`Move ${row.moveNum} thinking times`}
              >
                {row.whitePly !== null && (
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
                )}
                {row.blackPly !== null && (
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
  );
}
