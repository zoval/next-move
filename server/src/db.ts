import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppRepository,
  GameRecord,
  GameSummaryRecord,
  InsertChessComResult,
  InsertGameParams,
  ListGamesFilter,
  MoveAnalysisRecord,
  PaginatedGamesResult,
  PublicUser,
  SaveAnalysisInput,
  UserRecord,
} from './types.js';

export type { InsertGameParams, ListGamesFilter };

const GAME_FULL_COLUMNS =
  'id, source, external_url, white_player, black_player, white_rating, black_rating, result, time_control, time_class, played_at, pgn, status, white_accuracy, black_accuracy, analyzed_at, created_at';

const GAME_SUMMARY_COLUMNS =
  'id, source, external_url, white_player, black_player, white_rating, black_rating, result, time_control, time_class, played_at, status, white_accuracy, black_accuracy, analyzed_at, created_at';

function encodeCursor(playedAt: string, id: number): string {
  return Buffer.from(JSON.stringify({ p: playedAt, i: id }), 'utf8').toString('base64url');
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export class NextMoveDB implements AppRepository {
  public readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath?: string) {
    const resolvedPath =
      dbPath ?? path.resolve(import.meta.dirname, '..', 'data', 'nextmove.db');

    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }

    this.db = new DatabaseSync(resolvedPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
    `);

    const gamesTable = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'games'")
      .get() as { name: string } | undefined;

    if (gamesTable) {
      const columns = this.db
        .prepare('PRAGMA table_info(games)')
        .all() as unknown as Array<{ name: string }>;
      const hasUserId = columns.some((col) => col.name === 'user_id');
      if (!hasUserId) {
        this.migrateLegacyGamesToMultiTenant();
      }
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('chesscom', 'manual')),
        external_url TEXT,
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
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, external_url),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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

      DROP INDEX IF EXISTS idx_move_analyses_game_id;
      DROP INDEX IF EXISTS idx_games_played_at;
      DROP INDEX IF EXISTS idx_games_played_at_id;
      DROP INDEX IF EXISTS idx_games_source_played_at;
      CREATE INDEX IF NOT EXISTS idx_games_user_played_at_id ON games(user_id, played_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_games_user_source_played_at ON games(user_id, source, played_at DESC, id DESC);
    `);

    this.db
      .prepare('DELETE FROM sessions WHERE expires_at <= ?')
      .run(new Date().toISOString());
  }

  private migrateLegacyGamesToMultiTenant(): void {
    this.db.exec('PRAGMA foreign_keys = OFF;');
    try {
      this.db.exec('BEGIN IMMEDIATE');
      const countRow = this.db
        .prepare('SELECT COUNT(*) AS count FROM games')
        .get() as { count: number };

      if (Number(countRow.count) > 0) {
        this.db
          .prepare(
            "INSERT OR IGNORE INTO users (id, username, username_lower, password_hash) VALUES ('legacy-local', 'legacy', 'legacy', '!disabled')"
          )
          .run();
      }

      this.db.exec(`
        CREATE TABLE games_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          source TEXT NOT NULL CHECK (source IN ('chesscom', 'manual')),
          external_url TEXT,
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
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(user_id, external_url),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        INSERT INTO games_new (
          id, user_id, source, external_url, white_player, black_player,
          white_rating, black_rating, result, time_control, time_class,
          played_at, pgn, status, white_accuracy, black_accuracy,
          analyzed_at, created_at
        )
        SELECT
          id, 'legacy-local', source, external_url, white_player, black_player,
          white_rating, black_rating, result, time_control, time_class,
          played_at, pgn, status, white_accuracy, black_accuracy,
          analyzed_at, created_at
        FROM games;

        DROP TABLE games;
        ALTER TABLE games_new RENAME TO games;
      `);

      const violations = this.db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new Error(`Legacy migration foreign key check failed (${violations.length} violations).`);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure when transaction is already inactive.
      }
      throw err;
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  async createUser(input: {
    id: string;
    username: string;
    usernameLower: string;
    passwordHash: string;
  }): Promise<PublicUser | null> {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO users (id, username, username_lower, password_hash)
      VALUES (?, ?, ?, ?)
      RETURNING id, username, created_at
    `);
    const row = stmt.get(
      input.id,
      input.username,
      input.usernameLower,
      input.passwordHash
    ) as unknown as PublicUser | undefined;
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      username: row.username,
      created_at: row.created_at,
    };
  }

  async findUserByUsername(usernameLower: string): Promise<UserRecord | null> {
    const row = this.db
      .prepare(
        'SELECT id, username, username_lower, password_hash, created_at FROM users WHERE username_lower = ?'
      )
      .get(usernameLower) as unknown as UserRecord | undefined;
    return row ?? null;
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void> {
    this.db
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'
      )
      .run(input.tokenHash, input.userId, input.expiresAt);
  }

  async findSessionUser(tokenHash: string): Promise<PublicUser | null> {
    const row = this.db
      .prepare(`
        SELECT u.id, u.username, u.created_at, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
      `)
      .get(tokenHash) as unknown as (PublicUser & { expires_at: string }) | undefined;

    if (!row) {
      return null;
    }

    if (row.expires_at <= new Date().toISOString()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }

    return {
      id: row.id,
      username: row.username,
      created_at: row.created_at,
    };
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  async purgeExpiredSessions(): Promise<number> {
    const info = this.db
      .prepare('DELETE FROM sessions WHERE expires_at <= ?')
      .run(new Date().toISOString());
    return Number(info.changes);
  }

  async listGames(
    userId: string,
    filter: ListGamesFilter = {}
  ): Promise<PaginatedGamesResult> {
    const rawLimit =
      typeof filter.limit === 'number' && Number.isFinite(filter.limit) ? filter.limit : 25;
    const limit = Math.min(100, Math.max(1, Math.trunc(rawLimit)));

    const clauses: string[] = ['user_id = ?'];
    const params: (string | number)[] = [userId];

    if (filter.search && filter.search.trim().length > 0) {
      const pattern = `%${escapeLikePattern(filter.search.trim())}%`;
      clauses.push("(white_player LIKE ? ESCAPE '\\' OR black_player LIKE ? ESCAPE '\\')");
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

    if (filter.cursor) {
      clauses.push('(played_at < ? OR (played_at = ? AND id < ?))');
      params.push(filter.cursor.playedAt, filter.cursor.playedAt, filter.cursor.id);
    }

    const where = `WHERE ${clauses.join(' AND ')}`;
    const stmt = this.db.prepare(
      `SELECT ${GAME_SUMMARY_COLUMNS} FROM games ${where} ORDER BY played_at DESC, id DESC LIMIT ?`
    );
    const rows = stmt.all(...params, limit + 1) as unknown as GameSummaryRecord[];

    const hasMore = rows.length > limit;
    const games = hasMore ? rows.slice(0, limit) : rows;
    const last = games[games.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.played_at, last.id) : null;

    return { games, nextCursor, hasMore };
  }

  async getGameById(
    userId: string,
    id: number
  ): Promise<{ game: GameRecord; analyses: MoveAnalysisRecord[] } | null> {
    const game = this.db
      .prepare(`SELECT ${GAME_FULL_COLUMNS} FROM games WHERE id = ? AND user_id = ?`)
      .get(id, userId) as unknown as GameRecord | undefined;

    if (!game) return null;

    const analyses = this.db
      .prepare('SELECT * FROM move_analyses WHERE game_id = ? ORDER BY ply ASC')
      .all(id) as unknown as MoveAnalysisRecord[];

    return { game, analyses };
  }

  async insertGame(userId: string, input: InsertGameParams): Promise<GameRecord> {
    const stmt = this.db.prepare(`
      INSERT INTO games (
        user_id, source, external_url, white_player, black_player,
        white_rating, black_rating, result, time_control,
        time_class, played_at, pgn, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
      RETURNING ${GAME_FULL_COLUMNS}
    `);

    return stmt.get(
      userId,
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
    ) as unknown as GameRecord;
  }

  async insertChessComGames(
    userId: string,
    games: InsertGameParams[]
  ): Promise<InsertChessComResult> {
    if (games.length === 0) {
      return { importedCount: 0, skippedCount: 0, importedGames: [] };
    }

    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO games (
        user_id, source, external_url, white_player, black_player,
        white_rating, black_rating, result, time_control,
        time_class, played_at, pgn, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
      RETURNING ${GAME_SUMMARY_COLUMNS}
    `);

    let importedCount = 0;
    let skippedCount = 0;
    const importedGames: GameSummaryRecord[] = [];

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const g of games) {
        const saved = insertStmt.get(
          userId,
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
        ) as unknown as GameSummaryRecord | undefined;

        if (saved) {
          importedCount += 1;
          importedGames.push(saved);
        } else {
          skippedCount += 1;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure when transaction is already inactive.
      }
      throw err;
    }

    return { importedCount, skippedCount, importedGames };
  }

  async saveAnalysis(
    userId: string,
    gameId: number,
    payload: SaveAnalysisInput
  ): Promise<{ game: GameRecord; analyses: MoveAnalysisRecord[] } | null> {
    const checkGame = this.db.prepare(
      'SELECT id, status FROM games WHERE id = ? AND user_id = ?'
    );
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
      WHERE id = ? AND user_id = ?
    `);
    const selectGame = this.db.prepare(
      `SELECT ${GAME_FULL_COLUMNS} FROM games WHERE id = ? AND user_id = ?`
    );
    const selectAnalyses = this.db.prepare(
      'SELECT * FROM move_analyses WHERE game_id = ? ORDER BY ply ASC'
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = checkGame.get(gameId, userId) as
        | { id: number; status: string }
        | undefined;
      if (!existing || existing.status !== 'completed') {
        this.db.exec('ROLLBACK');
        return null;
      }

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
      updateGame.run(payload.whiteAccuracy, payload.blackAccuracy, gameId, userId);

      const game = selectGame.get(gameId, userId) as unknown as GameRecord | undefined;
      const analyses = selectAnalyses.all(gameId) as unknown as MoveAnalysisRecord[];
      this.db.exec('COMMIT');

      if (!game) {
        return null;
      }
      return { game, analyses };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure when transaction is already inactive.
      }
      throw err;
    }
  }

  async deleteGame(userId: string, id: number): Promise<boolean> {
    const info = this.db
      .prepare('DELETE FROM games WHERE id = ? AND user_id = ?')
      .run(id, userId);
    return Number(info.changes) > 0;
  }

  async ping(): Promise<boolean> {
    if (this.closed) return false;
    try {
      this.db.prepare('SELECT 1 AS ok').get();
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
