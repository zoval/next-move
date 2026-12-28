import express, { Router, type Response } from 'express';
import { asyncHandler, noopMiddleware } from '../middleware/http.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { fetchChessComMonthlyGames } from '../services/chessComService.js';
import type { AuthUser, GameRepository } from '../types.js';
import {
  parseListQuery,
  parsePositiveIntId,
  validateAnalysisInput,
  validateManualGameInput,
  validateSyncChessComInput,
} from '../validation.js';

export interface GamesRouterOptions {
  rateLimits?: {
    enabled?: boolean;
    windowMs?: number;
    writeMax?: number;
    syncMax?: number;
  };
}

class UnauthorizedError extends Error {
  public readonly statusCode = 401;

  constructor(message = 'Authentication required.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

function getAuthenticatedUser(res: Response): AuthUser {
  const user = res.locals.user as AuthUser | undefined;
  if (!user || typeof user.id !== 'string' || user.id.length === 0) {
    throw new UnauthorizedError();
  }
  return user;
}

export function createGamesRouter(
  db: GameRepository,
  options: GamesRouterOptions = {}
): Router {
  const router = Router();
  const rateLimitsEnabled = options.rateLimits?.enabled !== false;
  const windowMs = options.rateLimits?.windowMs ?? 60_000;
  const writeMax = options.rateLimits?.writeMax ?? 30;
  const syncMax = options.rateLimits?.syncMax ?? 10;

  const writeLimiter = rateLimitsEnabled
    ? createRateLimiter({ windowMs, max: writeMax, keyPrefix: 'games-write' })
    : noopMiddleware;

  const syncLimiter = rateLimitsEnabled
    ? createRateLimiter({ windowMs, max: syncMax, keyPrefix: 'games-sync' })
    : noopMiddleware;

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const user = getAuthenticatedUser(res);
      const filter = parseListQuery(req.query as Record<string, unknown>);
      const result = await db.listGames(user.id, filter);
      res.json(result);
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const user = getAuthenticatedUser(res);
      const id = parsePositiveIntId(req.params.id);
      const record = await db.getGameById(user.id, id);
      if (!record) {
        res.status(404).json({ error: 'Game not found.' });
        return;
      }
      res.json(record);
    })
  );

  router.post(
    '/manual',
    writeLimiter,
    express.json({ limit: '64kb' }),
    asyncHandler(async (req, res) => {
      const user = getAuthenticatedUser(res);
      const input = validateManualGameInput(req.body);
      const saved = await db.insertGame(user.id, {
        source: 'manual',
        external_url: null,
        white_player: input.whitePlayer,
        black_player: input.blackPlayer,
        white_rating: input.whiteRating,
        black_rating: input.blackRating,
        result: input.result,
        time_control: input.timeControl,
        time_class: 'manual',
        played_at: input.playedAt,
        pgn: input.pgn,
      });

      res.status(201).json({ game: saved });
    })
  );

  router.post(
    '/sync-chesscom',
    syncLimiter,
    express.json({ limit: '4kb' }),
    asyncHandler(async (req, res) => {
      const user = getAuthenticatedUser(res);
      const { username, year, month } = validateSyncChessComInput(req.body);
      const fetched = await fetchChessComMonthlyGames(username, year, month);
      const { importedCount, skippedCount, importedGames } =
        await db.insertChessComGames(user.id, fetched);

      res.status(200).json({
        totalFetched: fetched.length,
        importedCount,
        skippedCount,
        games: importedGames,
      });
    })
  );

  router.post(
    '/:id/analysis',
    writeLimiter,
    express.json({ limit: '256kb' }),
    asyncHandler(async (req, res) => {
      const user = getAuthenticatedUser(res);
      const id = parsePositiveIntId(req.params.id);
      const payload = validateAnalysisInput(req.body);
      const updated = await db.saveAnalysis(user.id, id, payload);

      if (!updated) {
        res.status(404).json({ error: 'Completed game not found.' });
        return;
      }

      res.status(200).json(updated);
    })
  );

  router.delete(
    '/:id',
    writeLimiter,
    asyncHandler(async (req, res) => {
      const user = getAuthenticatedUser(res);
      const id = parsePositiveIntId(req.params.id);
      const deleted = await db.deleteGame(user.id, id);
      if (!deleted) {
        res.status(404).json({ error: 'Game not found.' });
        return;
      }

      res.status(200).json({ deleted: true });
    })
  );

  return router;
}
