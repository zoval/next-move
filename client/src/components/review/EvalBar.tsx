interface EvalBarProps {
  orientation: 'white' | 'black';
  whiteBarPercent: number;
  evalLabel: string;
  isReviewed: boolean;
  whiteAdvantage: boolean;
}

export function EvalBar({
  orientation,
  whiteBarPercent,
  evalLabel,
  isReviewed,
  whiteAdvantage,
}: EvalBarProps) {
  return (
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
  );
}
