import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { NextMoveDB } from './db.js';
import { createApp } from './app.js';
import { hashSessionToken } from './auth/session.js';
import { clearChessComCache } from './services/chessComService.js';
import type { AuthUser, MoveAnalysisRecord } from './types.js';

const SAMPLE_PGN = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0';

function makeMove(overrides: Partial<MoveAnalysisRecord> = {}): MoveAnalysisRecord {
  return {
    ply: 1,
    san: 'e4',
    uci: 'e2e4',
    side: 'w',
    classification: 'book',
    eval_cp: 25,
    eval_mate: null,
    win_prob_loss: 0,
    accuracy: 98,
    ...overrides,
  };
}

function makeChessComResponse(games: unknown[]): Response {
  return new Response(JSON.stringify({ games }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getSetCookieHeaders(res: request.Response): string[] {
  const header = res.headers['set-cookie'];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function getSessionCookieHeader(res: request.Response): string {
  const sessionHeader = getSetCookieHeaders(res).find((cookie) =>
    cookie.startsWith('nm_session=')
  );
  expect(sessionHeader).toBeDefined();
  return sessionHeader as string;
}

async function registerTestUser(
  app: Express,
  username: string,
  password = 'securepassword123'
): Promise<{ user: AuthUser; cookie: string }> {
  const res = await request(app).post('/api/auth/register').send({ username, password });
  expect(res.status).toBe(201);
  const cookie = getSessionCookieHeader(res).split(';')[0];
  return { user: res.body.user as AuthUser, cookie };
}

describe('Next Move Express API + SQLite', () => {
  let db: NextMoveDB;

  beforeEach(() => {
    vi.resetAllMocks();
    clearChessComCache();
    db = new NextMoveDB(':memory:');
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await db.close();
  });

  describe('GET /api/health', () => {
    it('returns 200 with ok status when DB is open', async () => {
      const app = createApp(db);
      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: 'ok',
        app: 'Next Move',
        db: 'ok',
      });
    });

    it('returns 503 degraded status when DB is closed', async () => {
      const app = createApp(db);
      await db.close();

      const res = await request(app).get('/api/health');

      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        status: 'degraded',
        app: 'Next Move',
        db: 'error',
      });
    });
  });

  describe('GET /api/games', () => {
    it('returns paginated summaries without pgn property', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'Alice',
        black_player: 'Bob',
        white_rating: 1450,
        black_rating: 1410,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      const res = await request(app).get('/api/games').set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body.hasMore).toBe(false);
      expect(res.body.nextCursor).toBeNull();
      expect(res.body.games).toHaveLength(1);
      expect(res.body.games[0].white_player).toBe('Alice');
      expect('pgn' in res.body.games[0]).toBe(false);
    });

    it('filters by search (escaping literal % and _), source, and analyzed status', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const percentGame = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: '100%Club',
        black_player: 'OpponentA',
        white_rating: 1500,
        black_rating: 1500,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      const underscoreGame = await db.insertGame(user.id, {
        source: 'chesscom',
        external_url: 'https://www.chess.com/game/live/1001',
        white_player: 'user_one',
        black_player: 'OpponentB',
        white_rating: 1600,
        black_rating: 1580,
        result: '0-1',
        time_control: '300',
        time_class: 'blitz',
        played_at: '2026-12-21T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'userXone',
        black_player: 'PlainPlayer',
        white_rating: 1400,
        black_rating: 1420,
        result: '1/2-1/2',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-22T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      await db.saveAnalysis(user.id, underscoreGame.id, {
        whiteAccuracy: 88,
        blackAccuracy: 91,
        moves: [makeMove()],
      });

      const percentRes = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ search: '%' });
      expect(percentRes.status).toBe(200);
      expect(percentRes.body.games).toHaveLength(1);
      expect(percentRes.body.games[0].id).toBe(percentGame.id);

      const underscoreRes = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ search: '_' });
      expect(underscoreRes.status).toBe(200);
      expect(underscoreRes.body.games).toHaveLength(1);
      expect(underscoreRes.body.games[0].id).toBe(underscoreGame.id);

      const sourceChessCom = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ source: 'chesscom' });
      expect(sourceChessCom.status).toBe(200);
      expect(sourceChessCom.body.games).toHaveLength(1);
      expect(sourceChessCom.body.games[0].id).toBe(underscoreGame.id);

      const sourceManual = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ source: 'manual' });
      expect(sourceManual.status).toBe(200);
      expect(sourceManual.body.games).toHaveLength(2);

      const analyzedTrue = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ analyzed: 'true' });
      expect(analyzedTrue.status).toBe(200);
      expect(analyzedTrue.body.games).toHaveLength(1);
      expect(analyzedTrue.body.games[0].id).toBe(underscoreGame.id);

      const analyzedFalse = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ analyzed: 'false' });
      expect(analyzedFalse.status).toBe(200);
      expect(analyzedFalse.body.games).toHaveLength(2);
    });

    it('paginates with keyset cursor in descending order with no duplicates', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const timestamps = [
        '2026-12-01T10:00:00.000Z',
        '2026-12-02T10:00:00.000Z',
        '2026-12-03T10:00:00.000Z',
        '2026-12-03T10:00:00.000Z', // tie-breaker by id DESC
        '2026-12-04T10:00:00.000Z',
      ];

      for (let i = 0; i < timestamps.length; i += 1) {
        await db.insertGame(user.id, {
          source: 'manual',
          external_url: null,
          white_player: `Player${i + 1}`,
          black_player: 'Bot',
          white_rating: 1200 + i * 10,
          black_rating: 1200,
          result: '1-0',
          time_control: '600',
          time_class: 'manual',
          played_at: timestamps[i],
          pgn: SAMPLE_PGN,
        });
      }

      const page1 = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '2' });
      expect(page1.status).toBe(200);
      expect(page1.body.games).toHaveLength(2);
      expect(page1.body.hasMore).toBe(true);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '2', cursor: page1.body.nextCursor });
      expect(page2.status).toBe(200);
      expect(page2.body.games).toHaveLength(2);
      expect(page2.body.hasMore).toBe(true);
      expect(typeof page2.body.nextCursor).toBe('string');

      const page3 = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '2', cursor: page2.body.nextCursor });
      expect(page3.status).toBe(200);
      expect(page3.body.games).toHaveLength(1);
      expect(page3.body.hasMore).toBe(false);
      expect(page3.body.nextCursor).toBeNull();

      const all = [...page1.body.games, ...page2.body.games, ...page3.body.games] as Array<{
        id: number;
        played_at: string;
      }>;
      expect(new Set(all.map((g) => g.id)).size).toBe(5);

      for (let i = 1; i < all.length; i += 1) {
        const prev = all[i - 1];
        const curr = all[i];
        const ordered =
          prev.played_at > curr.played_at ||
          (prev.played_at === curr.played_at && prev.id > curr.id);
        expect(ordered).toBe(true);
      }
    });

    it('rejects invalid cursor, non-numeric limit, and limit > 100 with 400 JSON', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const badCursor = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ cursor: 'not-valid!!!' });
      expect(badCursor.status).toBe(400);
      expect(badCursor.headers['content-type']).toContain('application/json');
      expect(badCursor.body.error).toBeTruthy();

      const badLimitText = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: 'abc' });
      expect(badLimitText.status).toBe(400);
      expect(badLimitText.headers['content-type']).toContain('application/json');

      const badLimitMax = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '101' });
      expect(badLimitMax.status).toBe(400);
      expect(badLimitMax.headers['content-type']).toContain('application/json');

      const badLimitZero = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '0' });
      expect(badLimitZero.status).toBe(400);
      expect(badLimitZero.headers['content-type']).toContain('application/json');
    });

    it('rejects valid base64url cursors with invalid inner date or id', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const badPayloads = [
        { p: 'not-a-date', i: 1 },
        { p: '2026-12-20T10:00:00.000Z', i: 0 },
        { p: '2026-12-20T10:00:00.000Z', i: -5 },
        { p: '2026-12-20T10:00:00.000Z', i: 1.5 },
        'not-an-object',
      ];

      for (const payload of badPayloads) {
        const cursor = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
        const res = await request(app)
          .get('/api/games')
          .set('Cookie', cookie)
          .query({ cursor });
        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/json');
      }
    });

    it('handles parseListQuery boundaries and rejects oversized search or repeated params', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const minLimit = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '1' });
      expect(minLimit.status).toBe(200);

      const maxLimit = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ limit: '100' });
      expect(maxLimit.status).toBe(200);

      const longSearch = await request(app)
        .get('/api/games')
        .set('Cookie', cookie)
        .query({ search: 'a'.repeat(81) });
      expect(longSearch.status).toBe(400);
      expect(longSearch.headers['content-type']).toContain('application/json');

      const repeatedSearch = await request(app)
        .get('/api/games?search=a&search=b')
        .set('Cookie', cookie);
      expect(repeatedSearch.status).toBe(400);
      expect(repeatedSearch.headers['content-type']).toContain('application/json');
    });
  });

  describe('GET /api/games/:id', () => {
    it('returns 400 for invalid game IDs', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      for (const badId of ['abc', '0', '-1', '1.5']) {
        const res = await request(app).get(`/api/games/${badId}`).set('Cookie', cookie);
        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/json');
      }
    });

    it('returns 404 for a non-existent game ID', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');
      const res = await request(app).get('/api/games/999999').set('Cookie', cookie);

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/json');
    });

    it('returns 200 with full pgn and analyses array for an existing game', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const inserted = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'Alice',
        black_player: 'Bob',
        white_rating: 1450,
        black_rating: 1410,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      await db.saveAnalysis(user.id, inserted.id, {
        whiteAccuracy: 95,
        blackAccuracy: 87,
        moves: [
          makeMove({ ply: 1, san: 'e4', uci: 'e2e4', side: 'w' }),
          makeMove({ ply: 2, san: 'e5', uci: 'e7e5', side: 'b', accuracy: 96 }),
        ],
      });

      const res = await request(app)
        .get(`/api/games/${inserted.id}`)
        .set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body.game.id).toBe(inserted.id);
      expect(res.body.game.pgn).toBe(SAMPLE_PGN);
      expect(res.body.analyses).toHaveLength(2);
      expect(res.body.analyses[0].ply).toBe(1);
      expect(res.body.analyses[1].ply).toBe(2);
    });
  });

  describe('POST /api/games/manual', () => {
    it('saves a valid completed manual game with 201', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const res = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          whiteRating: 1450,
          blackRating: 1410,
          result: '1-0',
          timeControl: '600',
          playedAt: '2026-12-20T10:00:00.000Z',
          pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6',
        });

      expect(res.status).toBe(201);
      expect(res.body.game.status).toBe('completed');
      expect(res.body.game.source).toBe('manual');
      expect(res.body.game.white_player).toBe('Alice');
      expect(res.body.game.black_player).toBe('Bob');

      const stored = await db.getGameById(user.id, res.body.game.id);
      expect(stored).not.toBeNull();
      expect(stored?.game.pgn).toBe('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
    });

    it('rejects invalid PGN, empty moves, and invalid result with 400', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const badPgn = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: 'not a valid chess pgn $$$',
        });
      expect(badPgn.status).toBe(400);

      const emptyMoves = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: '[Event "Empty"]\n\n*',
        });
      expect(emptyMoves.status).toBe(400);

      const badResult = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '*',
          pgn: SAMPLE_PGN,
        });
      expect(badResult.status).toBe(400);
    });

    it('rejects invalid playedAt date with 400 JSON (not 500)', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const res = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          playedAt: 'not-a-date',
          pgn: SAMPLE_PGN,
        });

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body.error).toMatch(/playedAt/i);
    });

    it('rejects invalid ratings and oversized whitePlayer with 400', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const invalidRatings = [50, 5000, 1500.5, '1500'];
      for (const rating of invalidRatings) {
        const res = await request(app)
          .post('/api/games/manual')
          .set('Cookie', cookie)
          .send({
            whitePlayer: 'Alice',
            blackPlayer: 'Bob',
            whiteRating: rating,
            result: '1-0',
            pgn: SAMPLE_PGN,
          });
        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/json');
      }

      const oversizedName = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'A'.repeat(81),
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(oversizedName.status).toBe(400);
      expect(oversizedName.headers['content-type']).toContain('application/json');

      const oldPlayedAt = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          playedAt: '1899-12-31T23:59:59.000Z',
          pgn: SAMPLE_PGN,
        });
      expect(oldPlayedAt.status).toBe(400);
      expect(oldPlayedAt.headers['content-type']).toContain('application/json');

      const longTimeControl = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          timeControl: '1'.repeat(33),
          pgn: SAMPLE_PGN,
        });
      expect(longTimeControl.status).toBe(400);
      expect(longTimeControl.headers['content-type']).toContain('application/json');
    });

    it('rejects oversized PGN (> 64KB) with 400 or 413 JSON', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');
      const hugePgn = `1. e4 e5 ${' '.repeat(66_000)}`;

      const res = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: hugePgn,
        });

      expect([400, 413]).toContain(res.status);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body.error).toBeTruthy();
    });

    it('rejects malformed JSON body with 400 JSON and no HTML stack trace', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const res = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Content-Type', 'application/json')
        .send('{ invalid json');

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body.error).toBeTruthy();
      expect(res.text).not.toContain('<html');
    });
  });

  describe('POST /api/games/sync-chesscom', () => {
    it('imports standard https games, skips non-chess and non-https URLs, deduplicates, and omits pgn', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
        makeChessComResponse([
          {
            url: 'https://www.chess.com/game/live/111111',
            pgn: '[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0',
            time_control: '600',
            time_class: 'rapid',
            end_time: 1_766_000_000,
            rules: 'chess',
            white: { username: 'alice', rating: 1500, result: 'win' },
            black: { username: 'bob', rating: 1480, result: 'checkmated' },
          },
          {
            url: 'https://www.chess.com/game/live/222222',
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            rules: 'bughouse',
            white: { username: 'alice', rating: 1500, result: 'win' },
            black: { username: 'bob', rating: 1480, result: 'resigned' },
          },
          {
            url: 'http://www.chess.com/game/live/333333',
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            rules: 'chess',
            white: { username: 'alice', rating: 1500, result: 'win' },
            black: { username: 'bob', rating: 1480, result: 'resigned' },
          },
        ])
      );
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const first = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'alice',
          year: 2025,
          month: 12,
        });

      expect(first.status).toBe(200);
      expect(first.body.totalFetched).toBe(1);
      expect(first.body.importedCount).toBe(1);
      expect(first.body.skippedCount).toBe(0);
      expect(first.body.games).toHaveLength(1);
      expect('pgn' in first.body.games[0]).toBe(false);

      const second = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'alice',
          year: 2025,
          month: 12,
        });

      expect(second.status).toBe(200);
      expect(second.body.totalFetched).toBe(1);
      expect(second.body.importedCount).toBe(0);
      expect(second.body.skippedCount).toBe(1);
      expect(second.body.games).toHaveLength(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns 404 for upstream 404 and negatively caches it', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => new Response('Not Found', { status: 404 }));
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const first = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'missinguser',
          year: 2025,
          month: 11,
        });
      expect(first.status).toBe(404);

      const second = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'missinguser',
          year: 2025,
          month: 11,
        });
      expect(second.status).toBe(404);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns 429 for upstream 429 and does NOT cache it', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => new Response('Rate limited', { status: 429 }));
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const first = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'ratelimited',
          year: 2025,
          month: 10,
        });
      expect(first.status).toBe(429);

      const second = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'ratelimited',
          year: 2025,
          month: 10,
        });
      expect(second.status).toBe(429);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('returns 502 for upstream 500 and does NOT cache it', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => new Response('Server error', { status: 500 }));
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const first = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'servererr',
          year: 2025,
          month: 9,
        });
      expect(first.status).toBe(502);

      const second = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'servererr',
          year: 2025,
          month: 9,
        });
      expect(second.status).toBe(502);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('returns 504 on upstream timeout / abort error', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
        .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const first = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'slowuser',
          year: 2025,
          month: 8,
        });
      expect(first.status).toBe(504);

      const second = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'slowuser',
          year: 2025,
          month: 8,
        });
      expect(second.status).toBe(504);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('coalesces concurrent in-flight requests for the same username/year/month into 1 fetch', async () => {
      let resolveFetch!: (value: Response) => void;
      const fetchPromise = new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });

      const fetchMock = vi.fn<typeof fetch>().mockReturnValue(fetchPromise);
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const req1 = request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'coalesce_user',
          year: 2025,
          month: 7,
        });
      const req2 = request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'coalesce_user',
          year: 2025,
          month: 7,
        });

      // Wait briefly so both requests enter fetchChessComMonthlyGames before resolving.
      await new Promise((resolve) => setTimeout(resolve, 25));

      resolveFetch(
        makeChessComResponse([
          {
            url: 'https://www.chess.com/game/live/777777',
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            time_control: '600',
            time_class: 'rapid',
            end_time: 1_752_000_000,
            rules: 'chess',
            white: { username: 'coalesce_user', rating: 1300, result: 'win' },
            black: { username: 'opponent', rating: 1290, result: 'resigned' },
          },
        ])
      );

      const [res1, res2] = await Promise.all([req1, req2]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res1.body.importedCount + res2.body.importedCount).toBe(1);
      expect(res1.body.skippedCount + res2.body.skippedCount).toBe(1);
    });

    it('deduplicates Chess.com games by external_url at the DB layer', async () => {
      const app = createApp(db);
      const { user } = await registerTestUser(app, 'alice');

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

      const first = await db.insertChessComGames(user.id, [game]);
      expect(first.importedCount).toBe(1);
      expect(first.skippedCount).toBe(0);

      const second = await db.insertChessComGames(user.id, [game]);
      expect(second.importedCount).toBe(0);
      expect(second.skippedCount).toBe(1);
    });

    it('rejects malformed Chess.com payloads with 502 without caching and skips invalid entries/hosts', async () => {
      const badBodies = ['null', '{}', '{"games":"bad"}', '[]'];
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      for (let i = 0; i < badBodies.length; i += 1) {
        const body = badBodies[i];
        const fetchMock = vi.fn<typeof fetch>().mockImplementation(
          async () =>
            new Response(body, {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
        );
        vi.stubGlobal('fetch', fetchMock);

        const first = await request(app)
          .post('/api/games/sync-chesscom')
          .set('Cookie', cookie)
          .send({
            username: `badshape${i}`,
            year: 2025,
            month: 5,
          });
        expect(first.status).toBe(502);

        const second = await request(app)
          .post('/api/games/sync-chesscom')
          .set('Cookie', cookie)
          .send({
            username: `badshape${i}`,
            year: 2025,
            month: 5,
          });
        expect(second.status).toBe(502);
        expect(fetchMock).toHaveBeenCalledTimes(2);
      }

      // Invalid JSON syntax -> 502 and not cached
      const badJsonFetch = vi.fn<typeof fetch>().mockImplementation(
        async () =>
          new Response('{not json', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
      );
      vi.stubGlobal('fetch', badJsonFetch);
      const badJsonRes = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'badjsonuser',
          year: 2025,
          month: 5,
        });
      expect(badJsonRes.status).toBe(502);

      // Skips non-string pgn, null entry, and non-chess.com HTTPS hosts
      const filterFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
        makeChessComResponse([
          null,
          {
            url: 'https://www.chess.com/game/live/800001',
            pgn: 12345,
            rules: 'chess',
          },
          {
            url: 'https://evil.example/game/live/800002',
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            rules: 'chess',
          },
          {
            url: 'https://evilchess.com/game/live/800003',
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            rules: 'chess',
          },
          {
            url: 'https://chess.com/game/live/800004',
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            rules: 'chess',
            time_control: 600,
            time_class: null,
            white: { username: '  ', rating: 1400, result: 'win' },
            black: { username: 'bob', rating: 1380, result: 'resigned' },
          },
        ])
      );
      vi.stubGlobal('fetch', filterFetch);

      const filtered = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'filteruser',
          year: 2025,
          month: 5,
        });
      expect(filtered.status).toBe(200);
      expect(filtered.body.importedCount).toBe(1);
      expect(filtered.body.games[0].white_player).toBe('White');
      expect(filtered.body.games[0].time_control).toBeNull();
    });

    it('returns 502 for oversized Chess.com Content-Length or chunked stream > 5MB', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(async () =>
          new Response('{"games":[]}', {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': String(5 * 1024 * 1024 + 100),
            },
          })
        )
        .mockImplementationOnce(async () => {
          const chunk = new Uint8Array(1024 * 1024);
          let sent = 0;
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent < 6) {
                sent += 1;
                controller.enqueue(chunk);
              } else {
                controller.close();
              }
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        });
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const clRes = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'bigcluser',
          year: 2025,
          month: 4,
        });
      expect(clRes.status).toBe(502);

      const streamRes = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send({
          username: 'bigstreamuser',
          year: 2025,
          month: 4,
        });
      expect(streamRes.status).toBe(502);
    });

    it('caps concurrent outbound Chess.com fetches at 2', async () => {
      let inFlightCount = 0;
      let maxInFlight = 0;
      const resolvers: Array<() => void> = [];

      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
        inFlightCount += 1;
        maxInFlight = Math.max(maxInFlight, inFlightCount);
        await new Promise<void>((resolve) => {
          resolvers.push(() => {
            inFlightCount -= 1;
            resolve();
          });
        });
        return makeChessComResponse([]);
      });
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const allDone = Promise.all(
        ['sem1', 'sem2', 'sem3', 'sem4'].map((username) =>
          request(app)
            .post('/api/games/sync-chesscom')
            .set('Cookie', cookie)
            .send({
              username,
              year: 2025,
              month: 3,
            })
        )
      );

      try {
        await new Promise((resolve) => setTimeout(resolve, 35));
        expect(inFlightCount).toBe(2);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        while (resolvers.length > 0 || inFlightCount > 0) {
          const next = resolvers.shift();
          if (next) {
            next();
          }
          await new Promise((resolve) => setTimeout(resolve, 15));
        }

        const responses = await allDone;
        for (const res of responses) {
          expect(res.status).toBe(200);
        }
      } finally {
        while (resolvers.length > 0) {
          resolvers.shift()?.();
        }
      }

      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(maxInFlight).toBeLessThanOrEqual(2);
    });
  });

  describe('POST /api/games/:id/analysis', () => {
    it('returns 404 for a non-existent game', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'alice');

      const res = await request(app)
        .post('/api/games/999999/analysis')
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [makeMove()],
        });

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/json');
    });

    it('rejects invalid analysis payloads with 400', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const game = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'Alice',
        black_player: 'Bob',
        white_rating: 1450,
        black_rating: 1410,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      const badAccuracy = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 105,
          blackAccuracy: 85,
          moves: [makeMove()],
        });
      expect(badAccuracy.status).toBe(400);

      const missingWinProbLoss = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [
            {
              ply: 1,
              san: 'e4',
              uci: 'e2e4',
              side: 'w',
              classification: 'book',
              eval_cp: 20,
              eval_mate: null,
              accuracy: 98,
            },
          ],
        });
      expect(missingWinProbLoss.status).toBe(400);

      const missingMoveAccuracy = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [
            {
              ply: 1,
              san: 'e4',
              uci: 'e2e4',
              side: 'w',
              classification: 'book',
              eval_cp: 20,
              eval_mate: null,
              win_prob_loss: 0,
            },
          ],
        });
      expect(missingMoveAccuracy.status).toBe(400);

      const duplicatePly = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [
            makeMove({ ply: 1, san: 'e4', uci: 'e2e4', side: 'w' }),
            makeMove({ ply: 1, san: 'd4', uci: 'd2d4', side: 'w' }),
          ],
        });
      expect(duplicatePly.status).toBe(400);

      const badUci = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [makeMove({ uci: 'z9z9' })],
        });
      expect(badUci.status).toBe(400);

      const badClassification = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [
            makeMove({
              classification: 'brilliant' as MoveAnalysisRecord['classification'],
            }),
          ],
        });
      expect(badClassification.status).toBe(400);

      const zeroPly = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [makeMove({ ply: 0 })],
        });
      expect(zeroPly.status).toBe(400);

      const emptyMoves = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [],
        });
      expect(emptyMoves.status).toBe(400);
    });

    it('returns 404 when saving analysis on a deleted game', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const game = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'Alice',
        black_player: 'Bob',
        white_rating: 1450,
        black_rating: 1410,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      await db.deleteGame(user.id, game.id);

      const res = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 90,
          blackAccuracy: 85,
          moves: [makeMove()],
        });
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/json');
    });

    it('persists analysis and replaces old plies on re-analysis', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const game = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'Alice',
        black_player: 'Bob',
        white_rating: 1450,
        black_rating: 1410,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      const first = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 92.4,
          blackAccuracy: 84.1,
          moves: [
            makeMove({ ply: 1, san: 'e4', uci: 'e2e4', side: 'w', classification: 'book' }),
            makeMove({
              ply: 2,
              san: 'e5',
              uci: 'e7e5',
              side: 'b',
              classification: 'good',
              accuracy: 82,
            }),
          ],
        });
      expect(first.status).toBe(200);
      expect(first.body.game.white_accuracy).toBe(92.4);
      expect(first.body.analyses).toHaveLength(2);

      const second = await request(app)
        .post(`/api/games/${game.id}/analysis`)
        .set('Cookie', cookie)
        .send({
          whiteAccuracy: 76.5,
          blackAccuracy: 95.2,
          moves: [
            makeMove({
              ply: 1,
              san: 'e4',
              uci: 'e2e4',
              side: 'w',
              classification: 'best',
              accuracy: 99,
            }),
            makeMove({
              ply: 2,
              san: 'e5',
              uci: 'e7e5',
              side: 'b',
              classification: 'excellent',
              accuracy: 95,
            }),
            makeMove({
              ply: 3,
              san: 'Nf3',
              uci: 'g1f3',
              side: 'w',
              classification: 'mistake',
              win_prob_loss: 12,
              accuracy: 54,
            }),
          ],
        });
      expect(second.status).toBe(200);
      expect(second.body.game.white_accuracy).toBe(76.5);
      expect(second.body.game.black_accuracy).toBe(95.2);
      expect(second.body.analyses).toHaveLength(3);
      expect(second.body.analyses[0].classification).toBe('best');
      expect(second.body.analyses[2].ply).toBe(3);

      const reloaded = await request(app)
        .get(`/api/games/${game.id}`)
        .set('Cookie', cookie);
      expect(reloaded.status).toBe(200);
      expect(reloaded.body.analyses).toHaveLength(3);
    });
  });

  describe('DELETE /api/games/:id', () => {
    it('cascade-deletes move_analyses and returns 404 on second delete', async () => {
      const app = createApp(db);
      const { user, cookie } = await registerTestUser(app, 'alice');

      const game = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: 'Alice',
        black_player: 'Bob',
        white_rating: 1450,
        black_rating: 1410,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      await db.saveAnalysis(user.id, game.id, {
        whiteAccuracy: 90,
        blackAccuracy: 85,
        moves: [
          makeMove({ ply: 1, san: 'e4', uci: 'e2e4', side: 'w' }),
          makeMove({ ply: 2, san: 'e5', uci: 'e7e5', side: 'b' }),
        ],
      });

      const firstDel = await request(app)
        .delete(`/api/games/${game.id}`)
        .set('Cookie', cookie);
      expect(firstDel.status).toBe(200);
      expect(firstDel.body).toEqual({ deleted: true });

      const countRow = db.db
        .prepare('SELECT COUNT(*) AS count FROM move_analyses WHERE game_id = ?')
        .get(game.id) as { count: number };
      expect(countRow.count).toBe(0);

      const secondDel = await request(app)
        .delete(`/api/games/${game.id}`)
        .set('Cookie', cookie);
      expect(secondDel.status).toBe(404);
      expect(secondDel.headers['content-type']).toContain('application/json');
    });
  });

  describe('Security headers, CORS, 404 JSON, and rate limiting', () => {
    it('sets security headers, X-Request-Id, and hides X-Powered-By', async () => {
      const app = createApp(db);
      const res = await request(app).get('/api/health');

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['content-security-policy']).toContain("'wasm-unsafe-eval'");
      expect(res.headers['content-security-policy']).toContain("worker-src 'self';");
      expect(res.headers['content-security-policy']).toContain("form-action 'self'");
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('enforces CORS allowlist and strips null origin', async () => {
      const app = createApp(db, {
        corsOrigins: ['http://localhost:5173', 'null'],
      });

      const disallowed = await request(app)
        .get('/api/health')
        .set('Origin', 'https://evil.example');
      expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();

      const nullOrigin = await request(app)
        .get('/api/health')
        .set('Origin', 'null');
      expect(nullOrigin.headers['access-control-allow-origin']).toBeUndefined();

      const allowed = await request(app)
        .get('/api/health')
        .set('Origin', 'http://localhost:5173');
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('in production mode denies dev origins, sets HSTS, and sets no-store on /api/health', async () => {
      const app = createApp(db, { isProduction: true, corsOrigins: [] });

      const res = await request(app)
        .get('/api/health')
        .set('Origin', 'http://localhost:5173');

      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['strict-transport-security']).toBe(
        'max-age=31536000; includeSubDomains'
      );
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('returns 404 (not index.html) for missing /assets files when client/dist exists', async () => {
      const clientDistPath = path.resolve(import.meta.dirname, '..', '..', 'client', 'dist');
      if (!fs.existsSync(clientDistPath)) {
        return;
      }

      const app = createApp(db);
      const res = await request(app).get('/assets/nonexistent.js');
      expect(res.status).toBe(404);
    });

    it('returns 404 JSON for unknown /api routes', async () => {
      const app = createApp(db);
      const res = await request(app).get('/api/does-not-exist');

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body.error).toBeTruthy();
      expect(res.text).not.toContain('<html');
    });

    it('exempts /api/health and returns 429 with Retry-After once generalMax is exceeded', async () => {
      const setupApp = createApp(db, { rateLimits: { enabled: false } });
      const { cookie } = await registerTestUser(setupApp, 'ratelimituser');

      const app = createApp(db, {
        rateLimits: {
          enabled: true,
          windowMs: 60_000,
          generalMax: 3,
          writeMax: 2,
          syncMax: 2,
        },
      });

      expect((await request(app).get('/api/games').set('Cookie', cookie)).status).toBe(200);
      expect((await request(app).get('/api/games').set('Cookie', cookie)).status).toBe(200);
      expect((await request(app).get('/api/games').set('Cookie', cookie)).status).toBe(200);

      const limited = await request(app).get('/api/games').set('Cookie', cookie);
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toBeTruthy();
      expect(limited.headers['content-type']).toContain('application/json');

      // Health probe remains unthrottled
      expect((await request(app).get('/api/health')).status).toBe(200);
    });

    it('enforces writeMax rate limit on POST /api/games/manual', async () => {
      const app = createApp(db, {
        rateLimits: {
          enabled: true,
          windowMs: 60_000,
          generalMax: 20,
          writeMax: 2,
          syncMax: 2,
        },
      });
      const { cookie } = await registerTestUser(app, 'writelimituser');

      const payload = {
        whitePlayer: 'Alice',
        blackPlayer: 'Bob',
        result: '1-0',
        pgn: SAMPLE_PGN,
      };

      expect(
        (await request(app).post('/api/games/manual').set('Cookie', cookie).send(payload))
          .status
      ).toBe(201);
      expect(
        (await request(app).post('/api/games/manual').set('Cookie', cookie).send(payload))
          .status
      ).toBe(201);

      const limited = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .send(payload);
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toBeTruthy();
      expect(limited.headers['content-type']).toContain('application/json');
    });

    it('enforces syncMax rate limit on POST /api/games/sync-chesscom', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => makeChessComResponse([]));
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db, {
        rateLimits: {
          enabled: true,
          windowMs: 60_000,
          generalMax: 20,
          writeMax: 2,
          syncMax: 2,
        },
      });
      const { cookie } = await registerTestUser(app, 'synclimituser');

      const payload = { username: 'synclimit', year: 2025, month: 6 };
      expect(
        (
          await request(app)
            .post('/api/games/sync-chesscom')
            .set('Cookie', cookie)
            .send(payload)
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .post('/api/games/sync-chesscom')
            .set('Cookie', cookie)
            .send(payload)
        ).status
      ).toBe(200);

      const limited = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', cookie)
        .send(payload);
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toBeTruthy();
      expect(limited.headers['content-type']).toContain('application/json');
    });
  });

  describe('Phase 2 Auth & Multi-Tenancy', () => {
    it('guards every /api/games route with 401 when unauthenticated or given an invalid cookie', async () => {
      const app = createApp(db);

      const routes: Array<() => request.Test> = [
        () => request(app).get('/api/games'),
        () => request(app).get('/api/games/1'),
        () =>
          request(app).post('/api/games/manual').send({
            whitePlayer: 'Alice',
            blackPlayer: 'Bob',
            result: '1-0',
            pgn: SAMPLE_PGN,
          }),
        () =>
          request(app).post('/api/games/sync-chesscom').send({
            username: 'alice',
            year: 2025,
            month: 12,
          }),
        () =>
          request(app).post('/api/games/1/analysis').send({
            whiteAccuracy: 90,
            blackAccuracy: 85,
            moves: [makeMove()],
          }),
        () => request(app).delete('/api/games/1'),
      ];

      for (const makeReq of routes) {
        const noCookie = await makeReq();
        expect(noCookie.status).toBe(401);
        expect(noCookie.body).toEqual({ error: 'Authentication required.' });

        const badCookie = await makeReq().set('Cookie', 'nm_session=invalid-token-123');
        expect(badCookie.status).toBe(401);
        expect(badCookie.body).toEqual({ error: 'Authentication required.' });
      }
    });

    it('GET /api/auth/me returns null when unauthenticated and sanitized user when authenticated', async () => {
      const app = createApp(db);

      const unauth = await request(app).get('/api/auth/me');
      expect(unauth.status).toBe(200);
      expect(unauth.body).toEqual({ user: null });

      const { user, cookie } = await registerTestUser(app, 'Alice');
      const auth = await request(app).get('/api/auth/me').set('Cookie', cookie);
      expect(auth.status).toBe(200);
      expect(auth.body.user).toEqual(user);
      expect(auth.body.user.username).toBe('Alice');
      expect('password_hash' in auth.body.user).toBe(false);
      expect('username_lower' in auth.body.user).toBe(false);
    });

    it('registers users with proper cookie attributes, case-insensitive uniqueness, and input validation', async () => {
      const devApp = createApp(db, { isProduction: false });

      const devRes = await request(devApp).post('/api/auth/register').send({
        username: 'Alice',
        password: 'securepassword123',
      });
      expect(devRes.status).toBe(201);
      expect('password_hash' in devRes.body.user).toBe(false);
      expect('username_lower' in devRes.body.user).toBe(false);

      const devCookieHeader = getSessionCookieHeader(devRes);
      expect(devCookieHeader).toContain('HttpOnly');
      expect(devCookieHeader).toContain('SameSite=Lax');
      expect(devCookieHeader).toContain('Path=/');
      expect(devCookieHeader).not.toContain('; Secure');

      const prodApp = createApp(db, { isProduction: true });
      const prodRes = await request(prodApp).post('/api/auth/register').send({
        username: 'Bob_Prod',
        password: 'securepassword123',
      });
      expect(prodRes.status).toBe(201);
      const prodCookieHeader = getSessionCookieHeader(prodRes);
      expect(prodCookieHeader).toContain('HttpOnly');
      expect(prodCookieHeader).toContain('SameSite=Lax');
      expect(prodCookieHeader).toContain('Path=/');
      expect(prodCookieHeader).toContain('; Secure');

      const dupRes = await request(devApp).post('/api/auth/register').send({
        username: 'alice',
        password: 'anotherpassword123',
      });
      expect(dupRes.status).toBe(409);

      for (const badUsername of ['ab', 'bad name!']) {
        const res = await request(devApp).post('/api/auth/register').send({
          username: badUsername,
          password: 'securepassword123',
        });
        expect(res.status).toBe(400);
      }

      for (const badPassword of ['short', 'a'.repeat(129)]) {
        const res = await request(devApp).post('/api/auth/register').send({
          username: 'validuser',
          password: badPassword,
        });
        expect(res.status).toBe(400);
      }
    });

    it('rotates session cookie on login and returns identical 401 for wrong password and unknown user', async () => {
      const app = createApp(db);
      const { cookie: oldCookie } = await registerTestUser(
        app,
        'Alice',
        'securepassword123'
      );

      const loginRes = await request(app)
        .post('/api/auth/login')
        .set('Cookie', oldCookie)
        .send({ username: 'ALICE', password: 'securepassword123' });

      expect(loginRes.status).toBe(200);
      expect('password_hash' in loginRes.body.user).toBe(false);
      expect('username_lower' in loginRes.body.user).toBe(false);

      const newCookie = getSessionCookieHeader(loginRes).split(';')[0];
      expect(newCookie).not.toBe(oldCookie);

      const oldCookieCheck = await request(app)
        .get('/api/games')
        .set('Cookie', oldCookie);
      expect(oldCookieCheck.status).toBe(401);

      const newCookieCheck = await request(app)
        .get('/api/games')
        .set('Cookie', newCookie);
      expect(newCookieCheck.status).toBe(200);

      const wrongPass = await request(app)
        .post('/api/auth/login')
        .send({ username: 'Alice', password: 'wrongpassword123' });
      expect(wrongPass.status).toBe(401);
      expect(wrongPass.body).toEqual({ error: 'Invalid username or password.' });

      const unknownUser = await request(app)
        .post('/api/auth/login')
        .send({ username: 'doesnotexist', password: 'wrongpassword123' });
      expect(unknownUser.status).toBe(401);
      expect(unknownUser.body).toEqual({ error: 'Invalid username or password.' });
    });

    it('logs out, sends clearing Set-Cookie, and invalidates the session token', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'Alice');

      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', cookie);

      expect(logoutRes.status).toBe(200);
      expect(logoutRes.body).toEqual({ loggedOut: true });

      const clearHeader = getSessionCookieHeader(logoutRes);
      expect(clearHeader).toContain('nm_session=');
      expect(clearHeader).toContain('Max-Age=0');

      const afterLogout = await request(app).get('/api/games').set('Cookie', cookie);
      expect(afterLogout.status).toBe(401);

      const prodApp = createApp(db, { isProduction: true });
      const prodUser = await registerTestUser(prodApp, 'AliceProdLogout');
      const prodLogoutRes = await request(prodApp)
        .post('/api/auth/logout')
        .set('Cookie', prodUser.cookie);
      expect(prodLogoutRes.status).toBe(200);
      const prodClearHeader = getSessionCookieHeader(prodLogoutRes);
      expect(prodClearHeader).toContain('HttpOnly');
      expect(prodClearHeader).toContain('SameSite=Lax');
      expect(prodClearHeader).toContain('Path=/');
      expect(prodClearHeader).toContain('Max-Age=0');
      expect(prodClearHeader).toContain('; Secure');
    });

    it('revokes a pre-existing session cookie when another user registers', async () => {
      const app = createApp(db);
      const userA = await registerTestUser(app, 'RegRevokeA');

      const regB = await request(app)
        .post('/api/auth/register')
        .set('Cookie', userA.cookie)
        .send({ username: 'RegRevokeB', password: 'securepassword123' });
      expect(regB.status).toBe(201);

      const userBCookie = getSessionCookieHeader(regB).split(';')[0];
      expect(userBCookie).not.toBe(userA.cookie);

      const oldACheck = await request(app)
        .get('/api/games')
        .set('Cookie', userA.cookie);
      expect(oldACheck.status).toBe(401);

      const newBCheck = await request(app)
        .get('/api/auth/me')
        .set('Cookie', userBCookie);
      expect(newBCheck.status).toBe(200);
      expect(newBCheck.body.user.username).toBe('RegRevokeB');
    });

    it('rejects and purges expired sessions from SQLite', async () => {
      const app = createApp(db);
      const { cookie } = await registerTestUser(app, 'Alice');

      const rawToken = decodeURIComponent(cookie.slice('nm_session='.length));
      const tokenHash = hashSessionToken(rawToken);

      db.db
        .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
        .run('2020-01-01T00:00:00.000Z', tokenHash);

      const res = await request(app).get('/api/games').set('Cookie', cookie);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Authentication required.' });

      const remaining = db.db
        .prepare('SELECT COUNT(*) AS count FROM sessions WHERE token_hash = ?')
        .get(tokenHash) as { count: number };
      expect(remaining.count).toBe(0);
    });

    it('enforces cross-user isolation (IDOR prevention) and never exposes user_id', async () => {
      const app = createApp(db);
      const userA = await registerTestUser(app, 'UserAlpha');
      const userB = await registerTestUser(app, 'UserBeta');

      const created = await request(app)
        .post('/api/games/manual')
        .set('Cookie', userA.cookie)
        .send({
          whitePlayer: 'AlphaWhite',
          blackPlayer: 'AlphaBlack',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(created.status).toBe(201);
      expect('user_id' in created.body.game).toBe(false);
      const gameId = created.body.game.id as number;

      const analyzed = await request(app)
        .post(`/api/games/${gameId}/analysis`)
        .set('Cookie', userA.cookie)
        .send({
          whiteAccuracy: 94.5,
          blackAccuracy: 81.2,
          moves: [
            makeMove({ ply: 1, san: 'e4', uci: 'e2e4', side: 'w' }),
            makeMove({ ply: 2, san: 'e5', uci: 'e7e5', side: 'b' }),
          ],
        });
      expect(analyzed.status).toBe(200);
      expect('user_id' in analyzed.body.game).toBe(false);

      // User B cannot read, overwrite analysis, delete, or list User A's game
      const bGet = await request(app)
        .get(`/api/games/${gameId}`)
        .set('Cookie', userB.cookie);
      expect(bGet.status).toBe(404);

      const bAnalysis = await request(app)
        .post(`/api/games/${gameId}/analysis`)
        .set('Cookie', userB.cookie)
        .send({
          whiteAccuracy: 10,
          blackAccuracy: 10,
          moves: [makeMove()],
        });
      expect(bAnalysis.status).toBe(404);

      const bDelete = await request(app)
        .delete(`/api/games/${gameId}`)
        .set('Cookie', userB.cookie);
      expect(bDelete.status).toBe(404);

      const bList = await request(app).get('/api/games').set('Cookie', userB.cookie);
      expect(bList.status).toBe(200);
      expect(bList.body.games).toHaveLength(0);

      // User A's game and analysis remain intact and omit user_id
      const aList = await request(app).get('/api/games').set('Cookie', userA.cookie);
      expect(aList.status).toBe(200);
      expect(aList.body.games).toHaveLength(1);
      expect('user_id' in aList.body.games[0]).toBe(false);

      const aGet = await request(app)
        .get(`/api/games/${gameId}`)
        .set('Cookie', userA.cookie);
      expect(aGet.status).toBe(200);
      expect('user_id' in aGet.body.game).toBe(false);
      expect(aGet.body.game.white_accuracy).toBe(94.5);
      expect(aGet.body.analyses).toHaveLength(2);
    });

    it('prevents cross-user leakage on search OR clauses with %, _, and normal terms', async () => {
      const app = createApp(db);
      const userA = await registerTestUser(app, 'SearchUserA');
      const userB = await registerTestUser(app, 'SearchUserB');

      await db.insertGame(userB.user.id, {
        source: 'manual',
        external_url: null,
        white_player: '100%Secret_Player',
        black_player: 'TargetOpponent',
        white_rating: 1500,
        black_rating: 1500,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-20T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      const userAGame = await db.insertGame(userA.user.id, {
        source: 'manual',
        external_url: null,
        white_player: '100%Own_Player',
        black_player: 'TargetOwn',
        white_rating: 1400,
        black_rating: 1400,
        result: '1-0',
        time_control: '600',
        time_class: 'manual',
        played_at: '2026-12-21T10:00:00.000Z',
        pgn: SAMPLE_PGN,
      });

      for (const term of ['%', '_', 'Target', 'Secret']) {
        const res = await request(app)
          .get('/api/games')
          .set('Cookie', userA.cookie)
          .query({ search: term });
        expect(res.status).toBe(200);
        const ids = (res.body.games as Array<{ id: number }>).map((g) => g.id);
        if (term === 'Secret') {
          expect(ids).toEqual([]);
        } else {
          expect(ids).toEqual([userAGame.id]);
        }
      }
    });

    it('deduplicates Chess.com external_url per user without cross-user collision', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
        makeChessComResponse([
          {
            url: 'https://www.chess.com/game/live/999001',
            pgn: '[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
            time_control: '600',
            time_class: 'rapid',
            end_time: 1_766_000_000,
            rules: 'chess',
            white: { username: 'shared_a', rating: 1500, result: 'win' },
            black: { username: 'shared_b', rating: 1490, result: 'resigned' },
          },
        ])
      );
      vi.stubGlobal('fetch', fetchMock);

      const app = createApp(db);
      const userA = await registerTestUser(app, 'shared_a');
      const userB = await registerTestUser(app, 'shared_b');

      const syncA1 = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', userA.cookie)
        .send({ username: 'shared_a', year: 2025, month: 12 });
      expect(syncA1.status).toBe(200);
      expect(syncA1.body.importedCount).toBe(1);
      expect(syncA1.body.skippedCount).toBe(0);
      expect('user_id' in syncA1.body.games[0]).toBe(false);

      const syncB1 = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', userB.cookie)
        .send({ username: 'shared_a', year: 2025, month: 12 });
      expect(syncB1.status).toBe(200);
      expect(syncB1.body.importedCount).toBe(1);
      expect(syncB1.body.skippedCount).toBe(0);
      expect('user_id' in syncB1.body.games[0]).toBe(false);

      const syncA2 = await request(app)
        .post('/api/games/sync-chesscom')
        .set('Cookie', userA.cookie)
        .send({ username: 'shared_a', year: 2025, month: 12 });
      expect(syncA2.status).toBe(200);
      expect(syncA2.body.importedCount).toBe(0);
      expect(syncA2.body.skippedCount).toBe(1);
    });

    it('rejects cross-site state-changing requests and allows dev origin', async () => {
      const app = createApp(db, { isProduction: false });
      const { cookie } = await registerTestUser(app, 'Alice');

      const badLogin = await request(app)
        .post('/api/auth/login')
        .set('Origin', 'https://evil.example')
        .send({ username: 'Alice', password: 'securepassword123' });
      expect(badLogin.status).toBe(403);
      expect(badLogin.body).toEqual({ error: 'Cross-site request rejected.' });

      const badManual = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(badManual.status).toBe(403);
      expect(badManual.body).toEqual({ error: 'Cross-site request rejected.' });

      const badDelete = await request(app)
        .delete('/api/games/1')
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example');
      expect(badDelete.status).toBe(403);
      expect(badDelete.body).toEqual({ error: 'Cross-site request rejected.' });

      const allowedManual = await request(app)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Origin', 'http://localhost:5173')
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(allowedManual.status).toBe(201);
    });

    it('enforces strict CSRF checks in production mode', async () => {
      const prodApp = createApp(db, { isProduction: true, corsOrigins: [] });
      const { cookie } = await registerTestUser(prodApp, 'AliceProdCsrf');

      const devOrigin = await request(prodApp)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Origin', 'http://localhost:5173')
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(devOrigin.status).toBe(403);
      expect(devOrigin.body).toEqual({ error: 'Cross-site request rejected.' });

      const nullOrigin = await request(prodApp)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Origin', 'null')
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(nullOrigin.status).toBe(403);
      expect(nullOrigin.body).toEqual({ error: 'Cross-site request rejected.' });

      const secFetchCrossSite = await request(prodApp)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Sec-Fetch-Site', 'cross-site')
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(secFetchCrossSite.status).toBe(403);
      expect(secFetchCrossSite.body).toEqual({ error: 'Cross-site request rejected.' });

      const sameOriginHttps = await request(prodApp)
        .post('/api/games/manual')
        .set('Cookie', cookie)
        .set('Host', 'nextmove.example.com')
        .set('Origin', 'https://nextmove.example.com')
        .send({
          whitePlayer: 'Alice',
          blackPlayer: 'Bob',
          result: '1-0',
          pgn: SAMPLE_PGN,
        });
      expect(sameOriginHttps.status).toBe(201);
    });

    it('enforces authMax rate limit on POST /api/auth/login with Retry-After', async () => {
      const app = createApp(db, {
        rateLimits: {
          enabled: true,
          authWindowMs: 60_000,
          authMax: 3,
          generalMax: 50,
          writeMax: 50,
          syncMax: 50,
        },
      });

      const payload = { username: 'nobody', password: 'wrongpassword123' };
      expect((await request(app).post('/api/auth/login').send(payload)).status).toBe(401);
      expect((await request(app).post('/api/auth/login').send(payload)).status).toBe(401);
      expect((await request(app).post('/api/auth/login').send(payload)).status).toBe(401);

      const limited = await request(app).post('/api/auth/login').send(payload);
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toBeTruthy();
      expect(limited.headers['content-type']).toContain('application/json');
    });

    it('migrates legacy Phase 1 SQLite schema to multi-tenant schema cleanly', async () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-mig-'));
      const tempDbPath = path.join(tempDir, 'legacy.db');
      const sharedExternalUrl = 'https://www.chess.com/game/live/legacy-555';

      const rawDb = new DatabaseSync(tempDbPath);
      rawDb.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE games (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source TEXT NOT NULL CHECK (source IN ('chesscom', 'manual')),
          external_url TEXT UNIQUE,
          white_player TEXT NOT NULL,
          black_player TEXT NOT NULL,
          white_rating INTEGER,
          black_rating INTEGER,
          result TEXT NOT NULL CHECK (result IN ('1-0', '0-1', '1/2-1/2')),
          time_control TEXT,
          time_class TEXT,
          played_at TEXT NOT NULL,
          pgn TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'completed' CHECK (status = 'completed'),
          white_accuracy REAL,
          black_accuracy REAL,
          analyzed_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE move_analyses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          game_id INTEGER NOT NULL,
          ply INTEGER NOT NULL,
          san TEXT NOT NULL,
          uci TEXT NOT NULL,
          side TEXT NOT NULL CHECK (side IN ('w', 'b')),
          classification TEXT NOT NULL CHECK (
            classification IN ('book', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder')
          ),
          eval_cp INTEGER,
          eval_mate INTEGER,
          win_prob_loss REAL NOT NULL,
          accuracy REAL NOT NULL,
          UNIQUE(game_id, ply),
          FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
        );
      `);

      const inserted = rawDb
        .prepare(
          `INSERT INTO games (
            source, external_url, white_player, black_player,
            white_rating, black_rating, result, time_control,
            time_class, played_at, pgn, white_accuracy, black_accuracy, analyzed_at
          ) VALUES (
            'chesscom', ?, 'LegacyWhite', 'LegacyBlack',
            1500, 1480, '1-0', '600', 'rapid',
            '2026-10-01T12:00:00.000Z', ?, 91.5, 84.0, datetime('now')
          ) RETURNING id`
        )
        .get(sharedExternalUrl, SAMPLE_PGN) as { id: number };

      rawDb
        .prepare(
          `INSERT INTO move_analyses (
            game_id, ply, san, uci, side, classification,
            eval_cp, eval_mate, win_prob_loss, accuracy
          ) VALUES (?, 1, 'e4', 'e2e4', 'w', 'book', 25, NULL, 0, 98)`
        )
        .run(inserted.id);

      rawDb
        .prepare(
          `INSERT INTO games (
            source, external_url, white_player, black_player,
            white_rating, black_rating, result, time_control,
            time_class, played_at, pgn
          ) VALUES
            ('manual', NULL, 'NullUrlOne', 'Opp1', 1400, 1400, '1-0', '600', 'manual', '2026-10-01T13:00:00.000Z', ?),
            ('manual', NULL, 'NullUrlTwo', 'Opp2', 1410, 1410, '0-1', '600', 'manual', '2026-10-01T14:00:00.000Z', ?)`
        )
        .run(SAMPLE_PGN, SAMPLE_PGN);

      rawDb.close();

      const migratedDb = new NextMoveDB(tempDbPath);
      try {
        const fkEnabled = migratedDb.db.prepare('PRAGMA foreign_keys').get() as {
          foreign_keys: number;
        };
        expect(Number(fkEnabled.foreign_keys)).toBe(1);

        const columns = migratedDb.db
          .prepare('PRAGMA table_info(games)')
          .all() as unknown as Array<{ name: string }>;
        expect(columns.some((col) => col.name === 'user_id')).toBe(true);

        const fkViolations = migratedDb.db.prepare('PRAGMA foreign_key_check').all();
        expect(fkViolations).toEqual([]);

        const nullUrlCount = migratedDb.db
          .prepare(
            "SELECT COUNT(*) AS count FROM games WHERE user_id = 'legacy-local' AND external_url IS NULL"
          )
          .get() as { count: number };
        expect(Number(nullUrlCount.count)).toBe(2);

        const legacyRow = migratedDb.db
          .prepare('SELECT id, user_id, external_url FROM games WHERE id = ?')
          .get(inserted.id) as { id: number; user_id: string; external_url: string };
        expect(legacyRow.user_id).toBe('legacy-local');
        expect(legacyRow.external_url).toBe(sharedExternalUrl);

        const legacyRecord = await migratedDb.getGameById('legacy-local', inserted.id);
        expect(legacyRecord).not.toBeNull();
        expect(legacyRecord?.game.white_player).toBe('LegacyWhite');
        expect(legacyRecord?.analyses).toHaveLength(1);
        expect(legacyRecord?.analyses[0].san).toBe('e4');

        // Two new registered users can both insert games with the exact same external_url
        const app = createApp(migratedDb);
        const userA = await registerTestUser(app, 'MigUserA');
        const userB = await registerTestUser(app, 'MigUserB');

        const gameParams = {
          source: 'chesscom' as const,
          external_url: sharedExternalUrl,
          white_player: 'SharedW',
          black_player: 'SharedB',
          white_rating: 1400,
          black_rating: 1400,
          result: '1-0' as const,
          time_control: '600',
          time_class: 'rapid',
          played_at: '2026-10-02T12:00:00.000Z',
          pgn: SAMPLE_PGN,
        };

        const insertedA = await migratedDb.insertChessComGames(userA.user.id, [gameParams]);
        const insertedB = await migratedDb.insertChessComGames(userB.user.id, [gameParams]);
        expect(insertedA.importedCount).toBe(1);
        expect(insertedB.importedCount).toBe(1);
      } finally {
        await migratedDb.close();
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it('migrates an empty legacy Phase 1 games table without creating legacy-local user', async () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-mig-empty-'));
      const tempDbPath = path.join(tempDir, 'legacy-empty.db');

      const rawDb = new DatabaseSync(tempDbPath);
      rawDb.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE games (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source TEXT NOT NULL CHECK (source IN ('chesscom', 'manual')),
          external_url TEXT UNIQUE,
          white_player TEXT NOT NULL,
          black_player TEXT NOT NULL,
          white_rating INTEGER,
          black_rating INTEGER,
          result TEXT NOT NULL CHECK (result IN ('1-0', '0-1', '1/2-1/2')),
          time_control TEXT,
          time_class TEXT,
          played_at TEXT NOT NULL,
          pgn TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'completed' CHECK (status = 'completed'),
          white_accuracy REAL,
          black_accuracy REAL,
          analyzed_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      rawDb.close();

      const migratedDb = new NextMoveDB(tempDbPath);
      try {
        const fkEnabled = migratedDb.db.prepare('PRAGMA foreign_keys').get() as {
          foreign_keys: number;
        };
        expect(Number(fkEnabled.foreign_keys)).toBe(1);

        const fkViolations = migratedDb.db.prepare('PRAGMA foreign_key_check').all();
        expect(fkViolations).toEqual([]);

        const legacyUser = migratedDb.db
          .prepare("SELECT id FROM users WHERE id = 'legacy-local'")
          .get();
        expect(legacyUser).toBeUndefined();
      } finally {
        await migratedDb.close();
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it('returns 503 degraded JSON when db.ping rejects inside /api/health', async () => {
      const pingSpy = vi.spyOn(db, 'ping').mockRejectedValueOnce(new Error('db offline'));
      const app = createApp(db);

      const res = await request(app).get('/api/health');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: 'degraded', app: 'Next Move', db: 'error' });
      expect(pingSpy).toHaveBeenCalledTimes(1);
    });
  });
});
