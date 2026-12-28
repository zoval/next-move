import { useEffect, useRef, type RefObject } from 'react';
import type { Move } from 'chess.js';
import {
  formatMoveDuration,
  type PlyClockInfo,
  type parsePgnClocks,
} from '../../lib/pgnClockParser';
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

function computeTimeWidthPct(
  clock: PlyClockInfo | undefined,
  maxSpent: number
): number {
  if (clock?.spentSeconds === null || clock?.spentSeconds === undefined) {
    return 0;
  }
  return Math.max(4, Math.min(100, (clock.spentSeconds / maxSpent) * 100));
}

function MoveCellButton({
  move,
  ply,
  analysis,
  isActive,
  activeMoveRef,
  onSelectPly,
}: {
  move: Move | null;
  ply: number | null;
  analysis: MoveAnalysisRecord | undefined;
  isActive: boolean;
  activeMoveRef: RefObject<HTMLButtonElement | null>;
  onSelectPly: (ply: number) => void;
}) {
  if (!move || ply === null) {
    return <span />;
  }

  return (
    <button
      ref={isActive ? activeMoveRef : null}
      type="button"
      aria-current={isActive ? 'step' : undefined}
      className={`move-cell-btn${isActive ? ' active' : ''}`}
      onClick={() => onSelectPly(ply)}
      title={
        analysis
          ? `${move.san}: ${CLASSIFICATION_LABELS[analysis.classification]} (${analysis.accuracy.toFixed(1)}%)`
          : move.san
      }
    >
      {analysis && (
        <span
          className={`cls-marker bg-cls-${analysis.classification}`}
          aria-hidden="true"
        />
      )}
      <span>{move.san}</span>
      {analysis && TAGGED_CLASSIFICATIONS.has(analysis.classification) && (
        <span className={`cls-tag-text cls-${analysis.classification}`}>
          {CLASSIFICATION_LABELS[analysis.classification]}
        </span>
      )}
    </button>
  );
}

function TimeBarRow({
  fillClass,
  clock,
  maxSpent,
}: {
  fillClass: 'time-bar-fill-white' | 'time-bar-fill-black';
  clock: PlyClockInfo | undefined;
  maxSpent: number;
}) {
  const widthPct = computeTimeWidthPct(clock, maxSpent);
  return (
    <div className="time-bar-row">
      <div className="time-bar-track" aria-hidden="true">
        <div className={fillClass} style={{ width: `${widthPct}%` }} />
      </div>
      <span className="time-bar-label">
        {formatMoveDuration(clock?.spentSeconds ?? null)}
      </span>
    </div>
  );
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

        return (
          <div
            key={row.moveNum}
            className={`move-row${clocks.hasClocks ? '' : ' no-clocks'}`}
          >
            <span className="move-num">{row.moveNum}.</span>

            <MoveCellButton
              move={whiteMove}
              ply={row.whitePly}
              analysis={whiteAnalysis}
              isActive={currentPly === row.whitePly}
              activeMoveRef={activeMoveRef}
              onSelectPly={onSelectPly}
            />

            <MoveCellButton
              move={blackMove}
              ply={row.blackPly}
              analysis={blackAnalysis}
              isActive={currentPly === row.blackPly}
              activeMoveRef={activeMoveRef}
              onSelectPly={onSelectPly}
            />

            {clocks.hasClocks && (
              <div
                className="dual-time-stack"
                role="group"
                aria-label={`Move ${row.moveNum} thinking times`}
              >
                {row.whitePly !== null && (
                  <TimeBarRow
                    fillClass="time-bar-fill-white"
                    clock={whiteClock}
                    maxSpent={clocks.maxSpentSeconds}
                  />
                )}
                {row.blackPly !== null && (
                  <TimeBarRow
                    fillClass="time-bar-fill-black"
                    clock={blackClock}
                    maxSpent={clocks.maxSpentSeconds}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
