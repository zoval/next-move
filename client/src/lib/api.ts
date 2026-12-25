import type {
  AuthUser,
  GameRecord,
  GameResult,
  MoveAnalysisRecord,
  PaginatedGamesResponse,
  SyncChessComResult,
} from '../types';

const API_BASE = '/api';

export class ApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const { headers, ...rest } = init ?? {};
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...rest,
    headers: {
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
  });

  const data = (await res.json().catch((err: unknown) => {
    if (isAbortError(err)) throw err;
    return {};
  })) as T & { error?: string };
  if (!res.ok) {
    if (
      res.status === 401 &&
      unauthorizedHandler &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/register') &&
      !path.startsWith('/auth/me')
    ) {
      unauthorizedHandler();
    }
    throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  }
  return data;
}

export async function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser | null> {
  const data = await request<{ user: AuthUser | null }>('/auth/me', {
    signal,
  });
  return data.user ?? null;
}

export async function registerUser(
  payload: { username: string; password: string },
  signal?: AbortSignal
): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
  return data.user;
}

export async function loginUser(
  payload: { username: string; password: string },
  signal?: AbortSignal
): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
  return data.user;
}

export async function logoutUser(signal?: AbortSignal): Promise<void> {
  await request<{ loggedOut?: boolean }>('/auth/logout', {
    method: 'POST',
    signal,
  });
}

export async function fetchGames(params?: {
  search?: string;
  source?: string;
  analyzed?: string;
  cursor?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<PaginatedGamesResponse> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.source && params.source !== 'all') qs.set('source', params.source);
  if (params?.analyzed && params.analyzed !== 'all') qs.set('analyzed', params.analyzed);
  if (params?.cursor) qs.set('cursor', params.cursor);
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const data = await request<PaginatedGamesResponse>(`/games${suffix}`, {
    signal: params?.signal,
  });
  return {
    games: data.games,
    nextCursor: data.nextCursor ?? null,
    hasMore: Boolean(data.hasMore),
  };
}

export async function fetchGameDetail(
  id: number,
  signal?: AbortSignal
): Promise<{
  game: GameRecord;
  analyses: MoveAnalysisRecord[];
}> {
  return request<{ game: GameRecord; analyses: MoveAnalysisRecord[] }>(`/games/${id}`, {
    signal,
  });
}

export async function saveManualGame(
  payload: {
    whitePlayer: string;
    blackPlayer: string;
    whiteRating?: number | null;
    blackRating?: number | null;
    result: GameResult;
    timeControl?: string | null;
    playedAt?: string;
    pgn: string;
  },
  signal?: AbortSignal
): Promise<GameRecord> {
  const data = await request<{ game: GameRecord }>('/games/manual', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
  return data.game;
}

export async function syncChessComGames(
  payload: {
    username: string;
    year: number;
    month: number;
  },
  signal?: AbortSignal
): Promise<SyncChessComResult> {
  return request<SyncChessComResult>('/games/sync-chesscom', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export async function persistGameAnalysis(
  gameId: number,
  payload: {
    whiteAccuracy: number;
    blackAccuracy: number;
    moves: MoveAnalysisRecord[];
  },
  signal?: AbortSignal
): Promise<{ game: GameRecord; analyses: MoveAnalysisRecord[] }> {
  return request<{ game: GameRecord; analyses: MoveAnalysisRecord[] }>(
    `/games/${gameId}/analysis`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }
  );
}

export async function deleteGame(
  gameId: number,
  signal?: AbortSignal
): Promise<void> {
  await request<{ deleted: boolean }>(`/games/${gameId}`, {
    method: 'DELETE',
    signal,
  });
}
