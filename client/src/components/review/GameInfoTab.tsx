import type { GameRecord, MoveClassification } from '../../types';
import {
  CLASSIFICATION_LABELS,
  CLASSIFICATION_ORDER,
  formatAccuracy,
  isSafeHttpsUrl,
} from './constants';

interface GameInfoTabProps {
  game: GameRecord;
  isReviewed: boolean;
  summaryCounts: {
    white: Record<MoveClassification, number>;
    black: Record<MoveClassification, number>;
  };
}

export function GameInfoTab({
  game,
  isReviewed,
  summaryCounts,
}: GameInfoTabProps) {
  return (
    <div className="tab-content-pad">
      <div className="accuracy-pair">
        <div className="accuracy-box">
          <div className="accuracy-label">White Accuracy</div>
          <div className="accuracy-value">{formatAccuracy(game.white_accuracy)}</div>
        </div>
        <div className="accuracy-box">
          <div className="accuracy-label">Black Accuracy</div>
          <div className="accuracy-value">{formatAccuracy(game.black_accuracy)}</div>
        </div>
      </div>

      {isReviewed ? (
        <table className="breakdown-table">
          <caption className="sr-only">Move classification breakdown</caption>
          <thead>
            <tr>
              <th scope="col">Classification</th>
              <th scope="col" className="num">
                White
              </th>
              <th scope="col" className="num">
                Black
              </th>
            </tr>
          </thead>
          <tbody>
            {CLASSIFICATION_ORDER.map((cls) => (
              <tr key={cls}>
                <td>
                  <span
                    className={`cls-marker cls-marker-inline bg-cls-${cls}`}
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
        <p className="tab-muted-note">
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
              className="external-game-link"
            >
              Open on Chess.com
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
