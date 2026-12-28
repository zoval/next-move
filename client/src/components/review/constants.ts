import { Chess, type Move } from 'chess.js';
import { detectOpening, type DetectedOpening } from '../../lib/openings';
import { parsePgnClocks } from '../../lib/pgnClockParser';
import type { GameRecord, MoveClassification } from '../../types';

export const DEFAULT_START_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const CLASSIFICATION_ORDER: MoveClassification[] = [
  'book',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

export const CLASSIFICATION_LABELS: Record<MoveClassification, string> = {
  book: 'Book',
  great: 'Great',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

export interface FullMoveRow {
  moveNum: number;
  whitePly: number | null;
  blackPly: number | null;
}

export interface ParsedGameData {
  moves: Move[];
  fens: string[];
  startsWithBlack: boolean;
  opening: DetectedOpening;
  clocks: ReturnType<typeof parsePgnClocks>;
  whiteClockAtPly: (number | null)[];
  blackClockAtPly: (number | null)[];
}

export function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  return clean.slice(0, 2).toUpperCase();
}

export function formatAccuracy(val: number | null, fallback = '--'): string {
  return val !== null ? `${val.toFixed(1)}%` : fallback;
}

export function getFenTurn(fen: string | undefined): 'w' | 'b' {
  return fen?.split(/\s+/)[1] === 'b' ? 'b' : 'w';
}

export function resolvePgnStartFen(chess: Chess, verboseMoves: Move[]): string {
  return verboseMoves[0]?.before ?? (chess.header().FEN || DEFAULT_START_FEN);
}

export function createEmptyClassificationCounts(): Record<MoveClassification, number> {
  const counts = {} as Record<MoveClassification, number>;
  for (const cls of CLASSIFICATION_ORDER) {
    counts[cls] = 0;
  }
  return counts;
}

// Restrict external_url to credential-free HTTPS chess.com hosts before rendering in <a href>.
export function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      (host === 'chess.com' || host.endsWith('.chess.com'))
    );
  } catch {
    return false;
  }
}

export function parseGameForReview(game: GameRecord): ParsedGameData | null {
  const chess = new Chess();
  try {
    chess.loadPgn(game.pgn);
  } catch {
    return null;
  }

  const verboseMoves = chess.history({ verbose: true });
  const startFen = resolvePgnStartFen(chess, verboseMoves);
  const startsWithBlack = getFenTurn(startFen) === 'b';
  const fens: string[] = [startFen];
  for (const m of verboseMoves) {
    fens.push(m.after);
  }

  const sanList = verboseMoves.map((m) => m.san);
  const opening = detectOpening(sanList);
  const clocks = parsePgnClocks(
    game.pgn,
    verboseMoves.length,
    game.time_control,
    startsWithBlack
  );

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
        if (verboseMoves[i].color === 'w') whiteRem = info.remainingSeconds;
        else blackRem = info.remainingSeconds;
      }
      whiteClockAtPly[i + 1] = whiteRem;
      blackClockAtPly[i + 1] = blackRem;
    }
  }

  return {
    moves: verboseMoves,
    fens,
    startsWithBlack,
    opening,
    clocks,
    whiteClockAtPly,
    blackClockAtPly,
  };
}

export function buildFullMoveRows(
  movesLength: number,
  startsWithBlack = false
): FullMoveRow[] {
  const rows: FullMoveRow[] = [];
  if (startsWithBlack && movesLength > 0) {
    rows.push({
      moveNum: 1,
      whitePly: null,
      blackPly: 1,
    });
    for (let i = 1; i < movesLength; i += 2) {
      rows.push({
        moveNum: Math.floor((i + 1) / 2) + 1,
        whitePly: i + 1,
        blackPly: i + 1 < movesLength ? i + 2 : null,
      });
    }
    return rows;
  }

  for (let i = 0; i < movesLength; i += 2) {
    rows.push({
      moveNum: Math.floor(i / 2) + 1,
      whitePly: i + 1,
      blackPly: i + 1 < movesLength ? i + 2 : null,
    });
  }
  return rows;
}
