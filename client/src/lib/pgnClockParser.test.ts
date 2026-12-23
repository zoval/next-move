import { describe, expect, it } from 'vitest';
import {
  formatClockRemaining,
  formatMoveDuration,
  parsePgnClocks,
} from './pgnClockParser';

describe('PGN clock parser (both sides)', () => {
  it('parses remaining clock and move thinking time for both White and Black', () => {
    const samplePgn = `
[Event "Live Chess"]
[TimeControl "600"]

1. e4 {[%clk 0:09:55.0]} 1... c6 {[%clk 0:09:57.8]}
2. Nc3 {[%clk 0:09:48.8]} 2... d5 {[%clk 0:09:38.6]} 1-0
`;
    const parsed = parsePgnClocks(samplePgn, 4);

    expect(parsed.hasClocks).toBe(true);
    expect(parsed.initialSeconds).toBe(600);

    // Ply 0 (White 1. e4): 600 - 595.0 = 5.0s
    expect(parsed.perPly[0]).toEqual({ remainingSeconds: 595, spentSeconds: 5 });
    // Ply 1 (Black 1... c6): 600 - 597.8 = 2.2s
    expect(parsed.perPly[1]).toEqual({ remainingSeconds: 597.8, spentSeconds: 2.2 });
    // Ply 2 (White 2. Nc3): 595.0 - 588.8 = 6.2s
    expect(parsed.perPly[2]).toEqual({ remainingSeconds: 588.8, spentSeconds: 6.2 });
    // Ply 3 (Black 2... d5): 597.8 - 578.6 = 19.2s
    expect(parsed.perPly[3]).toEqual({ remainingSeconds: 578.6, spentSeconds: 19.2 });
  });

  it('handles manual PGNs without clock annotations gracefully', () => {
    const parsed = parsePgnClocks('1. e4 e5 2. Nf3 Nc6 1-0', 4);
    expect(parsed.hasClocks).toBe(false);
    expect(parsed.perPly).toHaveLength(4);
    expect(parsed.perPly[0].spentSeconds).toBeNull();
  });

  it('formats remaining clocks and move durations cleanly', () => {
    expect(formatClockRemaining(600)).toBe('10:00');
    expect(formatClockRemaining(14.3)).toBe('0:14.3');
    expect(formatMoveDuration(5)).toBe('5.0s');
    expect(formatMoveDuration(75)).toBe('1m 15s');
  });
});
