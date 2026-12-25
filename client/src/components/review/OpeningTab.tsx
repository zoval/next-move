import type { Move } from 'chess.js';
import type { DetectedOpening } from '../../lib/openings';

interface OpeningTabProps {
  opening: DetectedOpening;
  moves: Move[];
  totalPlies: number;
}

export function OpeningTab({ opening, moves, totalPlies }: OpeningTabProps) {
  return (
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
          {opening.name}
        </h2>
        <div className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
          ECO: {opening.eco} · Book plies matched: {opening.bookPlies}
        </div>
      </div>

      <div className="meta-list">
        <div className="meta-item">
          <span className="meta-key">Book Sequence</span>
          <span className="font-mono">
            {opening.bookPlies > 0
              ? moves
                  .slice(0, opening.bookPlies)
                  .map((m) => m.san)
                  .join(' ')
              : 'No book moves matched'}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-key">Left Theory</span>
          <span className="font-mono">
            {opening.bookPlies < totalPlies
              ? `Move ${Math.floor(opening.bookPlies / 2) + 1} (${
                  moves[opening.bookPlies]?.san ?? ''
                })`
              : 'Stayed in book'}
          </span>
        </div>
      </div>
    </div>
  );
}
