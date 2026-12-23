import { Router } from 'express';
import { Chess } from 'chess.js';
import type { NextMoveDB } from '../db.js';
import { fetchChessComMonthlyGames } from '../services/chessComService.js';
import type { GameResult, MoveClassification, SaveAnalysisInput, SaveManualGameInput } from '../types.js';

const VALID_RESULTS = new Set<GameResult>(['1-0', '0-1', '1/2-1/2']);
const VALID_CLASSIFICATIONS = new Set<MoveClassification>([
  'book',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
]);

export function createGamesRouter(db: NextMoveDB): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const source = typeof req.query.source === 'string' ? req.query.source : undefined;
    const analyzed = typeof req.query.analyzed === 'string' ? req.query.analyzed : undefined;

    const games = db.listGames({ search, source, analyzed });
    res.json({ games });
  });

  router.get('/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid game ID.' });
      return;
    }

    const record = db.getGameById(id);
    if (!record) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }

    res.json(record);
  });

  router.post('/manual', (req, res) => {
    const body = req.body as Partial<SaveManualGameInput>;
    const whitePlayer = (body.whitePlayer ?? '').trim() || 'White';
    const blackPlayer = (body.blackPlayer ?? '').trim() || 'Black';
    const result = body.result;
    const rawPgn = (body.pgn ?? '').trim();

    if (!result || !VALID_RESULTS.has(result)) {
      res.status(400).json({
        error: 'A completed game result (1-0, 0-1, or 1/2-1/2) is required before saving.',
      });
      return;
    }

    if (!rawPgn) {
      res.status(400).json({ error: 'Please record at least one move or paste a valid PGN.' });
      return;
    }

    const chess = new Chess();
    try {
      chess.loadPgn(rawPgn);
    } catch {
      res.status(400).json({ error: 'Invalid PGN notation. Please check the moves and try again.' });
      return;
    }

    if (chess.history().length === 0) {
      res.status(400).json({ error: 'A game must contain at least one legal move.' });
      return;
    }

    const playedAt = body.playedAt
      ? new Date(body.playedAt).toISOString()
      : new Date().toISOString();

    const saved = db.insertGame({
      source: 'manual',
      external_url: null,
      white_player: whitePlayer,
      black_player: blackPlayer,
      white_rating: typeof body.whiteRating === 'number' ? body.whiteRating : null,
      black_rating: typeof body.blackRating === 'number' ? body.blackRating : null,
      result,
      time_control: body.timeControl ? String(body.timeControl).trim() : null,
      time_class: 'manual',
      played_at: playedAt,
      pgn: rawPgn,
    });

    res.status(201).json({ game: saved });
  });

  router.post('/sync-chesscom', async (req, res) => {
    const { username, year, month } = req.body as {
      username?: string;
      year?: number;
      month?: number;
    };

    const now = new Date();
    const targetYear = Number(year ?? now.getFullYear());
    const targetMonth = Number(month ?? now.getMonth() + 1);

    if (!username || typeof username !== 'string') {
      res.status(400).json({ error: 'Chess.com username is required.' });
      return;
    }

    if (
      !Number.isInteger(targetYear) ||
      targetYear < 2007 ||
      targetYear > now.getFullYear() + 1 ||
      !Number.isInteger(targetMonth) ||
      targetMonth < 1 ||
      targetMonth > 12
    ) {
      res.status(400).json({ error: 'Please select a valid year and month.' });
      return;
    }

    try {
      const fetched = await fetchChessComMonthlyGames(username, targetYear, targetMonth);
      const { importedCount, skippedCount, importedGames } = db.insertChessComGames(fetched);
      res.json({
        totalFetched: fetched.length,
        importedCount,
        skippedCount,
        games: importedGames,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to sync Chess.com games.';
      res.status(502).json({ error: message });
    }
  });

  router.post('/:id/analysis', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid game ID.' });
      return;
    }

    const body = req.body as Partial<SaveAnalysisInput>;
    if (
      typeof body.whiteAccuracy !== 'number' ||
      typeof body.blackAccuracy !== 'number' ||
      !Array.isArray(body.moves) ||
      body.moves.length === 0
    ) {
      res.status(400).json({ error: 'Invalid post-game analysis payload.' });
      return;
    }

    for (const move of body.moves) {
      if (
        typeof move.ply !== 'number' ||
        typeof move.san !== 'string' ||
        typeof move.uci !== 'string' ||
        (move.side !== 'w' && move.side !== 'b') ||
        !VALID_CLASSIFICATIONS.has(move.classification)
      ) {
        res.status(400).json({ error: `Invalid move analysis entry at ply ${String(move.ply)}.` });
        return;
      }
    }

    const updated = db.saveAnalysis(id, {
      whiteAccuracy: body.whiteAccuracy,
      blackAccuracy: body.blackAccuracy,
      moves: body.moves,
    });

    if (!updated) {
      res.status(404).json({ error: 'Completed game not found.' });
      return;
    }

    res.json(updated);
  });

  router.delete('/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid game ID.' });
      return;
    }

    const deleted = db.deleteGame(id);
    if (!deleted) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }

    res.json({ deleted: true });
  });

  return router;
}
