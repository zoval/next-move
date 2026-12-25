export interface PlyClockInfo {
  /** Remaining clock seconds after this ply */
  remainingSeconds: number | null;
  /** Seconds spent thinking on this ply */
  spentSeconds: number | null;
}

/**
 * Parses a Chess.com TimeControl header such as "600", "180+2", or "300+0".
 */
export function parseTimeControl(timeControl: string | null | undefined): {
  baseSeconds: number | null;
  incrementSeconds: number;
} {
  if (!timeControl) return { baseSeconds: null, incrementSeconds: 0 };
  const cleaned = timeControl.trim();
  // Daily games like "1/86400" don't have rapid/blitz clock ticks
  if (cleaned.includes('/')) {
    return { baseSeconds: null, incrementSeconds: 0 };
  }
  const [basePart, incPart] = cleaned.split('+');
  const baseSeconds = Number(basePart);
  const incrementSeconds = incPart ? Number(incPart) : 0;
  if (!Number.isFinite(baseSeconds) || baseSeconds <= 0) {
    return { baseSeconds: null, incrementSeconds: 0 };
  }
  return {
    baseSeconds,
    incrementSeconds: Number.isFinite(incrementSeconds) && incrementSeconds >= 0 ? incrementSeconds : 0,
  };
}

/**
 * Parses a `[%clk H:MM:SS.d]` or `[%clk MM:SS]` timestamp string into seconds.
 */
export function parseClkTimestamp(clk: string): number | null {
  const parts = clk.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return null;
}

/**
 * Extracts per-ply remaining clock and time spent for both White and Black
 * from Chess.com PGN `{[%clk ...]}` annotations.
 */
export function parsePgnClocks(
  pgn: string,
  totalPlies: number,
  timeControl?: string | null,
  startsWithBlack = false
): {
  hasClocks: boolean;
  initialSeconds: number | null;
  perPly: PlyClockInfo[];
  maxSpentSeconds: number;
} {
  const tcHeaderMatch = pgn.match(/\[TimeControl\s+"([^"]+)"\]/);
  const { baseSeconds, incrementSeconds } = parseTimeControl(
    timeControl ?? tcHeaderMatch?.[1] ?? null
  );

  // Extract all [%clk ...] tokens in order of plies
  const clkMatches = [...pgn.matchAll(/\[%clk\s+([0-9:.]+)\]/g)];
  if (clkMatches.length === 0) {
    return {
      hasClocks: false,
      initialSeconds: baseSeconds,
      perPly: Array.from({ length: totalPlies }, () => ({
        remainingSeconds: null,
        spentSeconds: null,
      })),
      maxSpentSeconds: 0,
    };
  }

  const perPly: PlyClockInfo[] = [];
  let prevWhite = baseSeconds;
  let prevBlack = baseSeconds;
  let maxSpentSeconds = 0;

  for (let ply = 0; ply < totalPlies; ply++) {
    const rawClk = clkMatches[ply]?.[1];
    const remaining = rawClk ? parseClkTimestamp(rawClk) : null;
    const isWhite = startsWithBlack ? ply % 2 === 1 : ply % 2 === 0;
    const prev = isWhite ? prevWhite : prevBlack;

    let spent: number | null = null;
    if (remaining !== null && prev !== null) {
      // Account for increment on moves after the first move
      const inc = ply >= 2 ? incrementSeconds : 0;
      spent = Math.max(0, Math.round((prev + inc - remaining) * 10) / 10);
      if (spent > maxSpentSeconds) maxSpentSeconds = spent;
    } else if (remaining !== null && prev === null) {
      // Fallback when TimeControl header was omitted
      spent = 0;
    }

    if (remaining !== null) {
      if (isWhite) prevWhite = remaining;
      else prevBlack = remaining;
    }

    perPly.push({ remainingSeconds: remaining, spentSeconds: spent });
  }

  return {
    hasClocks: true,
    initialSeconds: baseSeconds,
    perPly,
    maxSpentSeconds: Math.max(maxSpentSeconds, 1),
  };
}

/**
 * Formats remaining clock time as MM:SS (or M:SS.d under 20s).
 */
export function formatClockRemaining(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '--:--';
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped - mins * 60;
  if (clamped < 20) {
    return `${mins}:${secs.toFixed(1).padStart(4, '0')}`;
  }
  const wholeSecs = Math.floor(secs);
  return `${String(mins).padStart(2, '0')}:${String(wholeSecs).padStart(2, '0')}`;
}

/**
 * Formats per-move thinking time cleanly (e.g., "0.5s", "33.3s", "1m 15s").
 */
export function formatMoveDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '';
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const remSecs = Math.round(seconds - mins * 60);
  return `${mins}m ${remSecs}s`;
}
