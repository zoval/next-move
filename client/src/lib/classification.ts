import type { MoveAnalysisRecord, MoveClassification } from '../types';

export interface EngineEval {
  /** Centipawn score from White's perspective */
  cp: number | null;
  /** Mate in N moves from White's perspective (+N = White mates, -N = Black mates) */
  mate: number | null;
  bestMove: string | null;
}

/**
 * Converts a centipawn evaluation (from the perspective of the side being measured)
 * into a 0-100 win probability using the standard Lichess sigmoid curve.
 */
export function cpToWinProbability(cp: number): number {
  const clamped = Math.max(-10000, Math.min(10000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/**
 * Converts a White-perspective EngineEval into a single effective centipawn number
 * from the perspective of `side` ('w' or 'b').
 */
export function evalToSideCp(ev: Pick<EngineEval, 'cp' | 'mate'>, side: 'w' | 'b'): number {
  const sign = side === 'w' ? 1 : -1;
  if (ev.mate !== null) {
    if (ev.mate === 0) return -10000;
    return ev.mate * sign > 0 ? 10000 : -10000;
  }
  return (ev.cp ?? 0) * sign;
}

/**
 * Computes per-move accuracy (0-100) from win-probability loss (0-100).
 */
export function winProbLossToAccuracy(winProbLoss: number): number {
  const loss = Math.max(0, winProbLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
}

/**
 * Classifies a played move based on win-probability drop, engine best-move match,
 * and whether the move lies inside opening book theory.
 */
export function classifyMove(params: {
  playedUci: string;
  bestMoveUci: string | null;
  beforeEval: EngineEval;
  afterEval: EngineEval;
  side: 'w' | 'b';
  isBookMove?: boolean;
}): {
  classification: MoveClassification;
  winProbLoss: number;
  accuracy: number;
} {
  const beforeCp = evalToSideCp(params.beforeEval, params.side);
  const afterCp = evalToSideCp(params.afterEval, params.side);
  const winBefore = cpToWinProbability(beforeCp);
  const winAfter = cpToWinProbability(afterCp);
  const winProbLoss = Math.max(0, Math.round((winBefore - winAfter) * 100) / 100);
  const accuracy = winProbLossToAccuracy(winProbLoss);

  if (params.isBookMove && winProbLoss <= 3.0) {
    return { classification: 'book', winProbLoss, accuracy: Math.max(accuracy, 95) };
  }

  const isEngineBest =
    params.bestMoveUci !== null &&
    params.playedUci.toLowerCase() === params.bestMoveUci.toLowerCase();

  // "Great" move: finds the exact engine best move in a critical/sharp position
  // where the player was under pressure or seizing a decisive swing.
  if (isEngineBest && winBefore >= 35 && winBefore <= 72 && Math.abs(beforeCp) >= 120) {
    return { classification: 'great', winProbLoss, accuracy: Math.max(accuracy, 98) };
  }

  if (isEngineBest || winProbLoss <= 0.5) {
    return { classification: 'best', winProbLoss, accuracy: Math.max(accuracy, 96) };
  }
  if (winProbLoss <= 2.0) {
    return { classification: 'excellent', winProbLoss, accuracy };
  }
  if (winProbLoss <= 5.0) {
    return { classification: 'good', winProbLoss, accuracy };
  }
  if (winProbLoss <= 10.0) {
    return { classification: 'inaccuracy', winProbLoss, accuracy };
  }
  if (winProbLoss <= 20.0) {
    return { classification: 'mistake', winProbLoss, accuracy };
  }
  return { classification: 'blunder', winProbLoss, accuracy };
}

/**
 * Computes average accuracy for White and Black from analyzed plies.
 */
export function computePlayerAccuracies(moves: MoveAnalysisRecord[]): {
  whiteAccuracy: number;
  blackAccuracy: number;
} {
  const whiteMoves = moves.filter((m) => m.side === 'w');
  const blackMoves = moves.filter((m) => m.side === 'b');

  const avg = (arr: MoveAnalysisRecord[]): number => {
    if (arr.length === 0) return 0;
    const sum = arr.reduce((acc, item) => acc + item.accuracy, 0);
    return Math.round((sum / arr.length) * 10) / 10;
  };

  return {
    whiteAccuracy: avg(whiteMoves),
    blackAccuracy: avg(blackMoves),
  };
}

/**
 * Formats a White-perspective evaluation for the post-game Eval Bar label.
 */
export function formatEvalLabel(cp: number | null, mate: number | null): string {
  if (mate !== null) {
    return `${mate > 0 ? '+' : '-'}M${Math.abs(mate)}`;
  }
  if (cp === null) return '0.0';
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

/**
 * Computes White's vertical bar height percentage (5% to 95%) for the post-game Eval Bar.
 */
export function evalToWhiteBarPercent(cp: number | null, mate: number | null): number {
  if (mate !== null) {
    return mate > 0 ? 96 : 4;
  }
  if (cp === null) return 50;
  const winProb = cpToWinProbability(cp);
  return Math.max(4, Math.min(96, winProb));
}
