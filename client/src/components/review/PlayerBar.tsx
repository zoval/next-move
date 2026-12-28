import { formatClockRemaining } from '../../lib/pgnClockParser';
import { getInitials } from './constants';

interface PlayerBarProps {
  name: string;
  rating: number | null;
  clock: number | null;
  active: boolean;
  showClock: boolean;
}

export function PlayerBar({
  name,
  rating,
  clock,
  active,
  showClock,
}: PlayerBarProps) {
  return (
    <div className="player-bar">
      <div className="player-identity">
        <span className="player-avatar" aria-hidden="true">
          {getInitials(name)}
        </span>
        <span className="player-name">{name}</span>
        {rating !== null && <span className="player-rating">({rating})</span>}
      </div>
      {showClock && (
        <div
          className={`player-clock${active ? ' active-turn' : ''}`}
          aria-label={`${name} remaining clock`}
        >
          {formatClockRemaining(clock)}
        </div>
      )}
    </div>
  );
}
