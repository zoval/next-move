import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { NextMoveDB } from './db.js';
import { createApp } from './app.js';

describe('Next Move Express API + SQLite', () => {
  let db: NextMoveDB;

  beforeEach(() => {
    db = new NextMoveDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('returns ok from /api/health', async () => {
    const app = createApp(db);
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('rejects invalid manual PGN and saves valid completed manual games', async () => {
    const app = createApp(db);

    const bad = await request(app).post('/api/games/manual').send({
      whitePlayer: 'Alice',
      blackPlayer: 'Bob',
      result: '1-0',
      pgn: 'not a valid chess pgn $$$',
    });
    expect(bad.status).toBe(400);

    const good = await request(app).post('/api/games/manual').send({
      whitePlayer: 'Alice',
      blackPlayer: 'Bob',
      whiteRating: 1450,
      blackRating: 1410,
      result: '1-0',
      pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6',
    });
    expect(good.status).toBe(201);
    expect(good.body.game.status).toBe('completed');
    expect(good.body.game.source).toBe('manual');

    const gameId = good.body.game.id;
    const analysisRes = await request(app)
      .post(`/api/games/${gameId}/analysis`)
      .send({
        whiteAccuracy: 92.4,
        blackAccuracy: 84.1,
        moves: [
          {
            ply: 1,
            san: 'e4',
            uci: 'e2e4',
            side: 'w',
            classification: 'book',
            eval_cp: 25,
            eval_mate: null,
            win_prob_loss: 0,
            accuracy: 98,
          },
          {
            ply: 2,
            san: 'e5',
            uci: 'e7e5',
            side: 'b',
            classification: 'book',
            eval_cp: 20,
            eval_mate: null,
            win_prob_loss: 0,
            accuracy: 97,
          },
        ],
      });

    expect(analysisRes.status).toBe(200);
    expect(analysisRes.body.game.white_accuracy).toBe(92.4);
    expect(analysisRes.body.analyses).toHaveLength(2);

    const del = await request(app).delete(`/api/games/${gameId}`);
    expect(del.status).toBe(200);
  });

  it('deduplicates Chess.com games by external_url', () => {
    const game = {
      source: 'chesscom' as const,
      external_url: 'https://www.chess.com/game/live/123456',
      white_player: 'player1',
      black_player: 'player2',
      white_rating: 1200,
      black_rating: 1210,
      result: '1-0' as const,
      time_control: '600',
      time_class: 'rapid',
      played_at: '2026-12-20T10:00:00.000Z',
      pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0',
    };

    const first = db.insertChessComGames([game]);
    expect(first.importedCount).toBe(1);
    expect(first.skippedCount).toBe(0);

    const second = db.insertChessComGames([game]);
    expect(second.importedCount).toBe(0);
    expect(second.skippedCount).toBe(1);
  });
});
