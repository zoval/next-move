import type {
  GameRecord,
  GameResult,
  MoveAnalysisRecord,
  SyncChessComResult,
} from '../types';

const API_BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchGames(params?: {
  search?: string;
  source?: string;
  analyzed?: string;
}): Promise<GameRecord[]> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.source && params.source !== 'all') qs.set('source', params.source);
  if (params?.analyzed && params.analyzed !== 'all') qs.set('analyzed', params.analyzed);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const data = await request<{ games: GameRecord[] }>(`/games${suffix}`);
  return data.games;
}

export async function fetchGameDetail(id: number): Promise<{
  game: GameRecord;
  analyses: MoveAnalysisRecord[];
}> {
  return request<{ game: GameRecord; analyses: MoveAnalysisRecord[] }>(`/games/${id}`);
}

export async function saveManualGame(payload: {
  whitePlayer: string;
  blackPlayer: string;
  whiteRating?: number | null;
  blackRating?: number | null;
  result: GameResult;
  timeControl?: string | null;
  playedAt?: string;
  pgn: string;
}): Promise<GameRecord> {
  const data = await request<{ game: GameRecord }>('/games/manual', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.game;
}

export async function syncChessComGames(payload: {
  username: string;
  year: number;
  month: number;
}): Promise<SyncChessComResult> {
  return request<SyncChessComResult>('/games/sync-chesscom', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function persistGameAnalysis(
  gameId: number,
  payload: {
    whiteAccuracy: number;
    blackAccuracy: number;
    moves: MoveAnalysisRecord[];
  }
): Promise<{ game: GameRecord; analyses: MoveAnalysisRecord[] }> {
  return request<{ game: GameRecord; analyses: MoveAnalysisRecord[] }>(
    `/games/${gameId}/analysis`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteGame(gameId: number): Promise<void> {
  await request<{ deleted: boolean }>(`/games/${gameId}`, {
    method: 'DELETE',
  });
}
