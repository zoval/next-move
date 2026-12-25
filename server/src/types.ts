export type GameSource = 'chesscom' | 'manual';

export type GameResult = '1-0' | '0-1' | '1/2-1/2';

export type MoveClassification =
  | 'book'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface GameRecord {
  id: number;
  source: GameSource;
  external_url: string | null;
  white_player: string;
  black_player: string;
  white_rating: number | null;
  black_rating: number | null;
  result: GameResult;
  time_control: string | null;
  time_class: string | null;
  played_at: string;
  pgn: string;
  status: 'completed';
  white_accuracy: number | null;
  black_accuracy: number | null;
  analyzed_at: string | null;
  created_at: string;
}

export interface MoveAnalysisRecord {
  id?: number;
  game_id?: number;
  ply: number;
  san: string;
  uci: string;
  side: 'w' | 'b';
  classification: MoveClassification;
  eval_cp: number | null;
  eval_mate: number | null;
  win_prob_loss: number;
  accuracy: number;
}

export interface SaveManualGameInput {
  whitePlayer: string;
  blackPlayer: string;
  whiteRating?: number | null;
  blackRating?: number | null;
  result: GameResult;
  timeControl?: string | null;
  playedAt?: string;
  pgn: string;
}

export interface SaveAnalysisInput {
  whiteAccuracy: number;
  blackAccuracy: number;
  moves: MoveAnalysisRecord[];
}

export type GameSummaryRecord = Omit<GameRecord, 'pgn'>;

export interface ListGamesCursor {
  playedAt: string;
  id: number;
}

export interface ListGamesFilter {
  search?: string;
  source?: GameSource;
  analyzed?: 'true' | 'false';
  limit?: number;
  cursor?: ListGamesCursor | null;
}

export interface PaginatedGamesResult {
  games: GameSummaryRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface InsertGameParams {
  source: GameSource;
  external_url: string | null;
  white_player: string;
  black_player: string;
  white_rating: number | null;
  black_rating: number | null;
  result: GameResult;
  time_control: string | null;
  time_class: string | null;
  played_at: string;
  pgn: string;
}

export interface InsertChessComResult {
  importedCount: number;
  skippedCount: number;
  importedGames: GameSummaryRecord[];
}

export interface PublicUser {
  id: string;
  username: string;
  created_at: string;
}

export interface UserRecord extends PublicUser {
  username_lower: string;
  password_hash: string;
}

export interface AuthRepository {
  createUser(input: {
    id: string;
    username: string;
    usernameLower: string;
    passwordHash: string;
  }): Promise<PublicUser | null>;
  findUserByUsername(usernameLower: string): Promise<UserRecord | null>;
  createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void>;
  findSessionUser(tokenHash: string): Promise<PublicUser | null>;
  deleteSession(tokenHash: string): Promise<void>;
  purgeExpiredSessions(): Promise<number>;
}

export interface GameRepository {
  listGames(userId: string, filter?: ListGamesFilter): Promise<PaginatedGamesResult>;
  getGameById(
    userId: string,
    id: number
  ): Promise<{ game: GameRecord; analyses: MoveAnalysisRecord[] } | null>;
  insertGame(userId: string, input: InsertGameParams): Promise<GameRecord>;
  insertChessComGames(
    userId: string,
    games: InsertGameParams[]
  ): Promise<InsertChessComResult>;
  saveAnalysis(
    userId: string,
    gameId: number,
    payload: SaveAnalysisInput
  ): Promise<{ game: GameRecord; analyses: MoveAnalysisRecord[] } | null>;
  deleteGame(userId: string, id: number): Promise<boolean>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export type AppRepository = GameRepository & AuthRepository;
