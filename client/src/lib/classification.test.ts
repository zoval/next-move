import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  computePlayerAccuracies,
  cpToWinProbability,
  evalToWhiteBarPercent,
  formatEvalLabel,
} from './classification';

describe('Stockfish move classification & accuracy math', () => {
  it('converts equal centipawns to 50% win probability', () => {
    expect(cpToWinProbability(0)).toBeCloseTo(50, 2);
    expect(cpToWinProbability(300)).toBeGreaterThan(70);
    expect(cpToWinProbability(-300)).toBeLessThan(30);
  });

  it('classifies book, best, inaccuracy, mistake, and blunder accurately', () => {
    const book = classifyMove({
      playedUci: 'e2e4',
      bestMoveUci: 'd2d4',
      beforeEval: { cp: 20, mate: null, bestMove: 'd2d4' },
      afterEval: { cp: 15, mate: null, bestMove: 'e7e5' },
      side: 'w',
      isBookMove: true,
    });
    expect(book.classification).toBe('book');

    const best = classifyMove({
      playedUci: 'g1f3',
      bestMoveUci: 'g1f3',
      beforeEval: { cp: 30, mate: null, bestMove: 'g1f3' },
      afterEval: { cp: 30, mate: null, bestMove: 'b8c6' },
      side: 'w',
    });
    expect(best.classification).toBe('best');

    const blunder = classifyMove({
      playedUci: 'f2f3',
      bestMoveUci: 'g1f3',
      beforeEval: { cp: 50, mate: null, bestMove: 'g1f3' },
      afterEval: { cp: -600, mate: null, bestMove: 'd8h4' },
      side: 'w',
    });
    expect(blunder.classification).toBe('blunder');
    expect(blunder.winProbLoss).toBeGreaterThan(20);
  });

  it('computes player accuracy averages per side', () => {
    const acc = computePlayerAccuracies([
      {
        ply: 1,
        san: 'e4',
        uci: 'e2e4',
        side: 'w',
        classification: 'best',
        eval_cp: 25,
        eval_mate: null,
        win_prob_loss: 0,
        accuracy: 100,
      },
      {
        ply: 2,
        san: 'e5',
        uci: 'e7e5',
        side: 'b',
        classification: 'good',
        eval_cp: 40,
        eval_mate: null,
        win_prob_loss: 2.5,
        accuracy: 89.4,
      },
      {
        ply: 3,
        san: 'Nf3',
        uci: 'g1f3',
        side: 'w',
        classification: 'excellent',
        eval_cp: 20,
        eval_mate: null,
        win_prob_loss: 1.0,
        accuracy: 95.6,
      },
    ]);

    expect(acc.whiteAccuracy).toBe(97.8);
    expect(acc.blackAccuracy).toBe(89.4);
  });

  it('formats eval labels and clamps eval bar heights', () => {
    expect(formatEvalLabel(145, null)).toBe('+1.4');
    expect(formatEvalLabel(-230, null)).toBe('-2.3');
    expect(formatEvalLabel(0, null)).toBe('0.0');
    expect(formatEvalLabel(null, 3)).toBe('+M3');
    expect(formatEvalLabel(null, -2)).toBe('-M2');

    expect(evalToWhiteBarPercent(0, null)).toBeCloseTo(50, 1);
    expect(evalToWhiteBarPercent(null, 1)).toBe(96);
    expect(evalToWhiteBarPercent(null, -1)).toBe(4);
  });
});
