import { describe, expect, it } from 'vitest';
import type { GameRecord } from '../../types';
import {
  buildFullMoveRows,
  CLASSIFICATION_ORDER,
  createEmptyClassificationCounts,
  formatAccuracy,
  getFenTurn,
  getInitials,
  isSafeHttpsUrl,
  parseGameForReview,
} from './constants';

function makeGame(overrides: Partial<GameRecord> = {}): GameRecord {
  return {
    id: 1,
    source: 'chesscom',
    external_url: 'https://www.chess.com/game/live/12345',
    white_player: 'Alice',
    black_player: 'Bob',
    white_rating: 1500,
    black_rating: 1480,
    result: '1-0',
    time_control: '600',
    time_class: 'rapid',
    played_at: '2026-01-01T12:00:00.000Z',
    pgn: '',
    status: 'completed',
    white_accuracy: null,
    black_accuracy: null,
    analyzed_at: null,
    created_at: '2026-01-01T12:00:00.000Z',
    ...overrides,
  };
}

describe('review constants helpers', () => {
  describe('parseGameForReview', () => {
    it('parses standard game moves, fens, opening, and O(1) clock arrays', () => {
      const pgn = `[Event "Live Chess"]
[TimeControl "600"]

1. e4 {[%clk 0:09:55.0]} 1... c5 {[%clk 0:09:58.0]}
2. Nf3 {[%clk 0:09:50.0]} 2... d6 {[%clk 0:09:52.0]} 1-0`;
      const parsed = parseGameForReview(makeGame({ pgn }));

      expect(parsed).not.toBeNull();
      expect(parsed!.moves).toHaveLength(4);
      expect(parsed!.fens).toHaveLength(5);
      expect(parsed!.fens[0]).toBe(
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
      );
      expect(parsed!.opening.name).toContain('Sicilian');
      expect(parsed!.clocks.hasClocks).toBe(true);
      expect(parsed!.whiteClockAtPly).toEqual([600, 595, 595, 590, 590]);
      expect(parsed!.blackClockAtPly).toEqual([600, 600, 598, 598, 592]);
    });

    it('preserves custom starting position from [SetUp "1"] / [FEN] headers', () => {
      const customFen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
      const pgn = `[SetUp "1"]
[FEN "${customFen}"]

1. e4 Kd7 1/2-1/2`;
      const parsed = parseGameForReview(makeGame({ pgn, time_control: null }));

      expect(parsed).not.toBeNull();
      expect(parsed!.moves).toHaveLength(2);
      expect(parsed!.fens).toHaveLength(3);
      expect(parsed!.fens[0]).toBe(customFen);
      expect(parsed!.clocks.hasClocks).toBe(false);
      expect(parsed!.whiteClockAtPly).toEqual([null, null, null]);
      expect(parsed!.blackClockAtPly).toEqual([null, null, null]);
    });

    it('handles Black-to-move [FEN] headers for startsWithBlack and clock attribution', () => {
      const customFen = '4k3/8/8/8/8/8/4P3/4K3 b - - 0 1';
      const pgn = `[SetUp "1"]
[FEN "${customFen}"]
[TimeControl "600"]

1... Kd7 {[%clk 0:09:50.0]}
2. e4 {[%clk 0:09:45.0]} 2... Ke6 {[%clk 0:09:40.0]} 1/2-1/2`;
      const parsed = parseGameForReview(makeGame({ pgn, time_control: '600' }));

      expect(parsed).not.toBeNull();
      expect(parsed!.startsWithBlack).toBe(true);
      expect(parsed!.clocks.hasClocks).toBe(true);
      expect(parsed!.whiteClockAtPly).toEqual([600, 600, 585, 585]);
      expect(parsed!.blackClockAtPly).toEqual([600, 590, 590, 580]);
      expect(buildFullMoveRows(3, true)).toEqual([
        { moveNum: 1, whitePly: null, blackPly: 1 },
        { moveNum: 2, whitePly: 2, blackPly: 3 },
      ]);
    });

    it('returns null for invalid PGN', () => {
      const parsed = parseGameForReview(
        makeGame({ pgn: '1. e4 illegalmove999 ???' })
      );
      expect(parsed).toBeNull();
    });
  });

  describe('buildFullMoveRows', () => {
    it('returns empty array for 0 plies', () => {
      expect(buildFullMoveRows(0)).toEqual([]);
    });

    it('handles odd ply counts with null blackPly on final row', () => {
      expect(buildFullMoveRows(3)).toEqual([
        { moveNum: 1, whitePly: 1, blackPly: 2 },
        { moveNum: 2, whitePly: 3, blackPly: null },
      ]);
    });

    it('handles even ply counts', () => {
      expect(buildFullMoveRows(4)).toEqual([
        { moveNum: 1, whitePly: 1, blackPly: 2 },
        { moveNum: 2, whitePly: 3, blackPly: 4 },
      ]);
    });
  });

  describe('getInitials', () => {
    it('returns first two uppercase letters for normal names', () => {
      expect(getInitials('Magnus')).toBe('MA');
    });

    it('trims surrounding whitespace', () => {
      expect(getInitials('  hikaru  ')).toBe('HI');
    });

    it('returns ? for empty or whitespace-only names', () => {
      expect(getInitials('')).toBe('?');
      expect(getInitials('   ')).toBe('?');
    });
  });

  describe('isSafeHttpsUrl', () => {
    it('accepts https URLs on chess.com and its subdomains', () => {
      expect(isSafeHttpsUrl('https://www.chess.com/game/live/12345')).toBe(true);
      expect(isSafeHttpsUrl('https://chess.com/game/daily/99')).toBe(true);
    });

    it('rejects non-https protocols, embedded credentials, spoofing hosts, and invalid URLs', () => {
      expect(isSafeHttpsUrl('http://www.chess.com/game/live/12345')).toBe(false);
      expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeHttpsUrl('https://user:pass@chess.com/game/1')).toBe(false);
      expect(isSafeHttpsUrl('https://evilchess.com/game/live/12345')).toBe(false);
      expect(isSafeHttpsUrl('not-a-valid-url')).toBe(false);
    });
  });

  describe('formatAccuracy, getFenTurn, and createEmptyClassificationCounts', () => {
    it('formats non-null accuracies to one decimal and falls back on null', () => {
      expect(formatAccuracy(94.26)).toBe('94.3%');
      expect(formatAccuracy(null)).toBe('--');
      expect(formatAccuracy(null, 'N/A')).toBe('N/A');
    });

    it('extracts active side from FEN strings', () => {
      expect(getFenTurn('4k3/8/8/8/8/8/4P3/4K3 b - - 0 1')).toBe('b');
      expect(getFenTurn('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')).toBe('w');
      expect(getFenTurn(undefined)).toBe('w');
    });

    it('initializes all classification buckets to zero', () => {
      const counts = createEmptyClassificationCounts();
      expect(Object.keys(counts)).toEqual(CLASSIFICATION_ORDER);
      for (const key of CLASSIFICATION_ORDER) {
        expect(counts[key]).toBe(0);
      }
    });
  });
});
