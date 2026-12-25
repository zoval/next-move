import type {
  AuthUser,
  GameRecord,
  GameResult,
  GameSource,
  GameSummaryRecord,
  MoveAnalysisRecord,
  MoveClassification,
  PaginatedGamesResponse,
  SaveAnalysisInput,
  SaveManualGameInput,
  SyncChessComResult,
} from '../../shared/types.js';

export type {
  AuthUser,
  GameRecord,
  GameResult,
  GameSource,
  GameSummaryRecord,
  MoveAnalysisRecord,
  MoveClassification,
  PaginatedGamesResponse,
  SaveAnalysisInput,
  SaveManualGameInput,
  SyncChessComResult,
};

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

export type PaginatedGamesResult = PaginatedGamesResponse;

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

export type PublicUser = AuthUser;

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
