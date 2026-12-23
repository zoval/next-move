import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  GameRecord,
  GameSource,
  MoveAnalysisRecord,
  SaveAnalysisInput,
} from './types.js';

export interface InsertGameParams {
  source: GameSource;
  external_url: string | null;
  white_player: string;
  black_player: string;
  white_rating: number | null;
  black_rating: number | null;
  result: '1-0' | '0-1' | '1/2-1/2';
  time_control: string | null;
  time_class: string | null;
  played_at: string;
  pgn: string;
}

export interface ListGamesFilter {
  search?: string;
  source?: string;
  analyzed?: string;
}

export class NextMoveDB {
  public readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath =
      dbPath ?? path.resolve(process.cwd(), 'data', 'nextmove.db');

    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }

    this.db = new DatabaseSync(resolvedPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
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

      CREATE TABLE IF NOT EXISTS move_analyses (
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

      CREATE INDEX IF NOT EXISTS idx_games_played_at ON games(played_at DESC);
      CREATE INDEX IF NOT EXISTS idx_move_analyses_game_id ON move_analyses(game_id, ply);
    `);
  }

  listGames(filter: ListGamesFilter = {}): GameRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    if (filter.search && filter.search.trim().length > 0) {
      const pattern = `%${filter.search.trim()}%`;
      clauses.push('(white_player LIKE ? OR black_player LIKE ?)');
      params.push(pattern, pattern);
    }

    if (filter.source === 'chesscom' || filter.source === 'manual') {
      clauses.push('source = ?');
      params.push(filter.source);
    }

    if (filter.analyzed === 'true') {
      clauses.push('analyzed_at IS NOT NULL');
    } else if (filter.analyzed === 'false') {
      clauses.push('analyzed_at IS NULL');
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = this.db.prepare(
      `SELECT * FROM games ${where} ORDER BY played_at DESC, id DESC`
    );
    return stmt.all(...params) as unknown as GameRecord[];
  }

  getGameById(id: number): { game: GameRecord; analyses: MoveAnalysisRecord[] } | null {
    const game = this.db
      .prepare('SELECT * FROM games WHERE id = ?')
      .get(id) as unknown as GameRecord | undefined;

    if (!game) return null;

    const analyses = this.db
      .prepare('SELECT * FROM move_analyses WHERE game_id = ? ORDER BY ply ASC')
      .all(id) as unknown as MoveAnalysisRecord[];

    return { game, analyses };
  }

  insertGame(input: InsertGameParams): GameRecord {
    const stmt = this.db.prepare(`
      INSERT INTO games (
        source, external_url, white_player, black_player,
        white_rating, black_rating, result, time_control,
        time_class, played_at, pgn, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
    `);

    const info = stmt.run(
      input.source,
      input.external_url,
      input.white_player,
      input.black_player,
      input.white_rating,
      input.black_rating,
      input.result,
      input.time_control,
      input.time_class,
      input.played_at,
      input.pgn
    );

    const insertedId = Number(info.lastInsertRowid);
    return this.db
      .prepare('SELECT * FROM games WHERE id = ?')
      .get(insertedId) as unknown as GameRecord;
  }

  insertChessComGames(games: InsertGameParams[]): {
    importedCount: number;
    skippedCount: number;
    importedGames: GameRecord[];
  } {
    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO games (
        source, external_url, white_player, black_player,
        white_rating, black_rating, result, time_control,
        time_class, played_at, pgn, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
    `);

    const findByUrlStmt = this.db.prepare(
      'SELECT * FROM games WHERE external_url = ?'
    );

    let importedCount = 0;
    let skippedCount = 0;
    const importedGames: GameRecord[] = [];

    this.db.exec('BEGIN');
    try {
      for (const g of games) {
        const info = insertStmt.run(
          g.source,
          g.external_url,
          g.white_player,
          g.black_player,
          g.white_rating,
          g.black_rating,
          g.result,
          g.time_control,
          g.time_class,
          g.played_at,
          g.pgn
        );
        if (Number(info.changes) > 0) {
          importedCount += 1;
          if (g.external_url) {
            const saved = findByUrlStmt.get(g.external_url) as unknown as GameRecord | undefined;
            if (saved) importedGames.push(saved);
          }
        } else {
          skippedCount += 1;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { importedCount, skippedCount, importedGames };
  }

  saveAnalysis(gameId: number, payload: SaveAnalysisInput): {
    game: GameRecord;
    analyses: MoveAnalysisRecord[];
  } | null {
    const existing = this.db
      .prepare('SELECT * FROM games WHERE id = ?')
      .get(gameId) as unknown as GameRecord | undefined;

    if (!existing || existing.status !== 'completed') {
      return null;
    }

    const deleteOld = this.db.prepare('DELETE FROM move_analyses WHERE game_id = ?');
    const insertMove = this.db.prepare(`
      INSERT INTO move_analyses (
        game_id, ply, san, uci, side, classification,
        eval_cp, eval_mate, win_prob_loss, accuracy
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateGame = this.db.prepare(`
      UPDATE games
      SET white_accuracy = ?, black_accuracy = ?, analyzed_at = datetime('now')
      WHERE id = ?
    `);

    this.db.exec('BEGIN');
    try {
      deleteOld.run(gameId);
      for (const m of payload.moves) {
        insertMove.run(
          gameId,
          m.ply,
          m.san,
          m.uci,
          m.side,
          m.classification,
          m.eval_cp,
          m.eval_mate,
          m.win_prob_loss,
          m.accuracy
        );
      }
      updateGame.run(payload.whiteAccuracy, payload.blackAccuracy, gameId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getGameById(gameId);
  }

  deleteGame(id: number): boolean {
    const info = this.db.prepare('DELETE FROM games WHERE id = ?').run(id);
    return Number(info.changes) > 0;
  }

  close(): void {
    this.db.close();
  }
}
