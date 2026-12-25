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

export type GameSummaryRecord = Omit<GameRecord, 'pgn'>;

export interface PaginatedGamesResponse {
  games: GameSummaryRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface SyncChessComResult {
  totalFetched: number;
  importedCount: number;
  skippedCount: number;
  games: GameSummaryRecord[];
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

export interface AuthUser {
  id: string;
  username: string;
  created_at: string;
}
