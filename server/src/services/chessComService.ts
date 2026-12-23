import type { InsertGameParams } from '../db.js';
import type { GameResult } from '../types.js';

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

export async function fetchChessComMonthlyGames(
  username: string,
  year: number,
  month: number
): Promise<InsertGameParams[]> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || !/^[a-z0-9_-]{2,40}$/i.test(cleanUser)) {
    throw new Error('Please enter a valid Chess.com username.');
  }

  const mm = String(month).padStart(2, '0');
  const url = `https://api.chess.com/pub/player/${encodeURIComponent(cleanUser)}/games/${year}/${mm}`;

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'NextMoveApp/1.0 (personal-post-game-chess-review)',
      Accept: 'application/json',
    },
  });

  if (response.status === 404) {
    throw new Error(
      `No Chess.com archive found for "${cleanUser}" in ${year}-${mm}. Check the username or try another month.`
    );
  }
  if (response.status === 429) {
    throw new Error('Chess.com rate limit reached. Please wait a moment and try again.');
  }
  if (!response.ok) {
    throw new Error(`Chess.com API returned HTTP ${response.status}.`);
  }

  const data = (await response.json()) as ChessComArchiveResponse;
  const rawGames = Array.isArray(data.games) ? data.games : [];

  const parsed: InsertGameParams[] = [];

  for (const g of rawGames) {
    // Only standard chess games with a complete PGN and finished result
    if (g.rules && g.rules !== 'chess') continue;
    if (!g.pgn || !g.url) continue;

    const result = normalizeResult(g);
    if (!result) continue;

    const playedAt = g.end_time
      ? new Date(g.end_time * 1000).toISOString()
      : new Date().toISOString();

    parsed.push({
      source: 'chesscom',
      external_url: g.url,
      white_player: g.white?.username ?? 'White',
      black_player: g.black?.username ?? 'Black',
      white_rating: typeof g.white?.rating === 'number' ? g.white.rating : null,
      black_rating: typeof g.black?.rating === 'number' ? g.black.rating : null,
      result,
      time_control: g.time_control ?? null,
      time_class: g.time_class ?? null,
      played_at: playedAt,
      pgn: g.pgn,
    });
  }

  return parsed;
}
