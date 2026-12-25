import type { GameResult, InsertGameParams } from '../types.js';

interface ChessComPlayer {
  username?: string;
  rating?: number;
  result?: string;
}

interface ChessComGame {
  url?: string;
  pgn?: string;
  time_control?: string;
  time_class?: string;
  end_time?: number;
  rules?: string;
  white?: ChessComPlayer;
  black?: ChessComPlayer;
}

interface ChessComArchiveResponse {
  games?: ChessComGame[];
}

type CacheEntry =
  | { kind: 'ok'; expiresAt: number; games: InsertGameParams[] }
  | { kind: 'not_found'; expiresAt: number; message: string };

const MAX_CACHE_ENTRIES = 100;
const CURRENT_MONTH_TTL_MS = 60_000;
const PAST_MONTH_TTL_MS = 600_000;
const NEGATIVE_CACHE_TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_PGN_BYTES = 65_536;
const MAX_OUTBOUND_CONCURRENCY = 2;
const MAX_QUEUE_LENGTH = 20;
const MAX_GAMES_PER_ARCHIVE = 2_000;

export class ChessComServiceError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'ChessComServiceError';
    this.statusCode = statusCode;
  }
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<InsertGameParams[]>>();

let activeOutbound = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeOutbound < MAX_OUTBOUND_CONCURRENCY) {
    activeOutbound += 1;
    return Promise.resolve();
  }
  if (waitQueue.length >= MAX_QUEUE_LENGTH) {
    return Promise.reject(
      new ChessComServiceError(
        'Chess.com sync queue is busy. Please try again shortly.',
        503
      )
    );
  }
  return new Promise<void>((resolve) => {
    waitQueue.push(resolve);
  });
}

function releaseSlot(): void {
  const next = waitQueue.shift();
  if (next) {
    next();
  } else if (activeOutbound > 0) {
    activeOutbound -= 1;
  }
}

function getCacheEntry(key: string): CacheEntry | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  // Re-insert to maintain LRU order.
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

function setCacheEntry(key: string, entry: CacheEntry): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, entry);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

function getPositiveTtlMs(year: number, month: number): number {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (year > currentYear || (year === currentYear && month >= currentMonth)) {
    return CURRENT_MONTH_TTL_MS;
  }
  return PAST_MONTH_TTL_MS;
}

export function clearChessComCache(): void {
  cache.clear();
  inFlight.clear();
}

function normalizeResult(game: ChessComGame): GameResult | null {
  if (game.pgn) {
    const match = game.pgn.match(/\[Result\s+"(1-0|0-1|1\/2-1\/2)"\]/);
    if (match) {
      return match[1] as GameResult;
    }
  }
  const whiteRes = game.white?.result;
  const blackRes = game.black?.result;
  if (whiteRes === 'win') return '1-0';
  if (blackRes === 'win') return '0-1';
  if (
    whiteRes &&
    ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(
      whiteRes
    )
  ) {
    return '1/2-1/2';
  }
  return null;
}

function isValidChessComUrl(value: string): boolean {
  try {
    const parsedUrl = new URL(value);
    const host = parsedUrl.hostname.toLowerCase();
    return (
      parsedUrl.protocol === 'https:' &&
      (host === 'chess.com' || host.endsWith('.chess.com'))
    );
  } catch {
    return false;
  }
}

function normalizePlayedAt(endTime: unknown): string {
  if (typeof endTime === 'number' && Number.isFinite(endTime) && endTime > 0) {
    try {
      return new Date(endTime * 1000).toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
}

function normalizeRating(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;
}

async function readResponseTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      if (response.body) {
        void response.body.cancel().catch(() => {});
      }
      throw new ChessComServiceError('Chess.com response exceeded size limit.', 502);
    }
  }

  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new ChessComServiceError('Chess.com response exceeded size limit.', 502);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes).toString('utf8');
  }

  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new ChessComServiceError('Chess.com response exceeded size limit.', 502);
  }
  return text;
}

async function fetchArchiveUncached(
  cacheKey: string,
  cleanUser: string,
  year: number,
  month: number,
  mm: string
): Promise<InsertGameParams[]> {
  const url = `https://api.chess.com/pub/player/${encodeURIComponent(cleanUser)}/games/${year}/${mm}`;

  await acquireSlot();
  try {
    let response: Response;
    let bodyText: string;

    try {
      response = await fetch(url, {
        headers: {
          'User-Agent': 'NextMoveApp/1.0 (personal-post-game-chess-review)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (response.status === 404) {
        void response.body?.cancel().catch(() => {});
        const message = `No Chess.com archive found for "${cleanUser}" in ${year}-${mm}. Check the username or try another month.`;
        setCacheEntry(cacheKey, {
          kind: 'not_found',
          expiresAt: Date.now() + NEGATIVE_CACHE_TTL_MS,
          message,
        });
        throw new ChessComServiceError(message, 404);
      }

      if (response.status === 429) {
        void response.body?.cancel().catch(() => {});
        throw new ChessComServiceError(
          'Chess.com rate limit reached. Please wait a moment and try again.',
          429
        );
      }

      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new ChessComServiceError(`Chess.com API returned HTTP ${response.status}.`, 502);
      }

      bodyText = await readResponseTextWithLimit(response, MAX_RESPONSE_BYTES);
    } catch (err) {
      if (err instanceof ChessComServiceError) {
        throw err;
      }
      if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
        throw new ChessComServiceError('Chess.com API request timed out. Please try again.', 504);
      }
      throw new ChessComServiceError('Failed to fetch games from Chess.com.', 502);
    }

    let data: unknown;
    try {
      data = JSON.parse(bodyText);
    } catch {
      throw new ChessComServiceError('Invalid JSON response from Chess.com.', 502);
    }

    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      !Array.isArray((data as ChessComArchiveResponse).games)
    ) {
      throw new ChessComServiceError('Invalid archive payload from Chess.com.', 502);
    }

    const rawGames = (data as ChessComArchiveResponse).games as unknown[];
    const parsed: InsertGameParams[] = [];

    for (const rawGame of rawGames) {
      if (parsed.length >= MAX_GAMES_PER_ARCHIVE) break;
      if (!rawGame || typeof rawGame !== 'object') continue;
      const g = rawGame as ChessComGame;
      // Only standard chess games with a complete PGN, valid HTTPS chess.com URL, and finished result
      if (g.rules && g.rules !== 'chess') continue;
      if (typeof g.pgn !== 'string' || typeof g.url !== 'string' || !g.pgn || !g.url) continue;
      if (Buffer.byteLength(g.pgn, 'utf8') > MAX_PGN_BYTES) continue;
      if (!isValidChessComUrl(g.url)) continue;

      const result = normalizeResult(g);
      if (!result) continue;

      const whitePlayer =
        typeof g.white?.username === 'string' && g.white.username.trim().length > 0
          ? g.white.username.trim()
          : 'White';
      const blackPlayer =
        typeof g.black?.username === 'string' && g.black.username.trim().length > 0
          ? g.black.username.trim()
          : 'Black';

      parsed.push({
        source: 'chesscom',
        external_url: g.url,
        white_player: whitePlayer,
        black_player: blackPlayer,
        white_rating: normalizeRating(g.white?.rating),
        black_rating: normalizeRating(g.black?.rating),
        result,
        time_control: typeof g.time_control === 'string' ? g.time_control : null,
        time_class: typeof g.time_class === 'string' ? g.time_class : null,
        played_at: normalizePlayedAt(g.end_time),
        pgn: g.pgn,
      });
    }

    setCacheEntry(cacheKey, {
      kind: 'ok',
      expiresAt: Date.now() + getPositiveTtlMs(year, month),
      games: parsed,
    });

    return parsed;
  } finally {
    releaseSlot();
  }
}

export async function fetchChessComMonthlyGames(
  username: string,
  year: number,
  month: number
): Promise<InsertGameParams[]> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || !/^[a-z0-9_-]{2,40}$/i.test(cleanUser)) {
    throw new ChessComServiceError('Please enter a valid Chess.com username.', 400);
  }

  const mm = String(month).padStart(2, '0');
  const cacheKey = `${cleanUser}:${year}:${mm}`;

  const cached = getCacheEntry(cacheKey);
  if (cached) {
    if (cached.kind === 'not_found') {
      throw new ChessComServiceError(cached.message, 404);
    }
    return cached.games;
  }

  const existing = inFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const promise = fetchArchiveUncached(cacheKey, cleanUser, year, month, mm).finally(() => {
    if (inFlight.get(cacheKey) === promise) {
      inFlight.delete(cacheKey);
    }
  });
  inFlight.set(cacheKey, promise);

  return promise;
}
