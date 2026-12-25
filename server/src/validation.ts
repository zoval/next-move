import { Chess } from 'chess.js';
import type {
  GameResult,
  GameSource,
  ListGamesCursor,
  ListGamesFilter,
  MoveAnalysisRecord,
  MoveClassification,
  SaveAnalysisInput,
} from './types.js';

const VALID_RESULTS = new Set<GameResult>(['1-0', '0-1', '1/2-1/2']);
const VALID_SOURCES = new Set<GameSource>(['chesscom', 'manual']);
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

const POSITIVE_INT_RE = /^\d+$/;
const USERNAME_RE = /^[a-z0-9_-]{2,40}$/i;
const AUTH_USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

const MAX_PGN_BYTES = 65_536;
const MAX_PLIES = 600;
const MAX_CURSOR_LENGTH = 256;
const MAX_SEARCH_LENGTH = 80;
const MAX_PLAYER_NAME_LENGTH = 80;
const MAX_TIME_CONTROL_LENGTH = 32;
const MAX_DATE_LENGTH = 40;
const MIN_RATING = 100;
const MAX_RATING = 4000;
const DEFAULT_LIST_LIMIT = 25;
const MAX_LIST_LIMIT = 100;

export class ValidationError extends Error {
  public readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export interface ValidatedManualGameInput {
  whitePlayer: string;
  blackPlayer: string;
  whiteRating: number | null;
  blackRating: number | null;
  result: GameResult;
  timeControl: string | null;
  playedAt: string;
  pgn: string;
}

export interface ValidatedSyncChessComInput {
  username: string;
  year: number;
  month: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readOptionalQueryString(
  query: Record<string, unknown>,
  key: string
): string | undefined {
  const value = query[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new ValidationError(`Query parameter "${key}" must be a single string.`);
  }
  return value;
}

function decodeCursor(raw: string): ListGamesCursor {
  if (raw.length === 0 || raw.length > MAX_CURSOR_LENGTH || !BASE64URL_RE.test(raw)) {
    throw new ValidationError('Invalid pagination cursor.');
  }

  let parsed: unknown;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    throw new ValidationError('Invalid pagination cursor.');
  }

  if (!isPlainObject(parsed)) {
    throw new ValidationError('Invalid pagination cursor.');
  }

  const p = parsed.p;
  const i = parsed.i;

  if (
    typeof p !== 'string' ||
    p.length === 0 ||
    p.length > MAX_DATE_LENGTH ||
    Number.isNaN(new Date(p).getTime())
  ) {
    throw new ValidationError('Invalid pagination cursor.');
  }

  if (typeof i !== 'number' || !Number.isSafeInteger(i) || i <= 0) {
    throw new ValidationError('Invalid pagination cursor.');
  }

  return { playedAt: p, id: i };
}

function parseOptionalRating(value: unknown, fieldName: string): number | null {
  if (value === undefined || value === null) return null;
  if (!isFiniteInteger(value) || value < MIN_RATING || value > MAX_RATING) {
    throw new ValidationError(
      `${fieldName} must be an integer between ${MIN_RATING} and ${MAX_RATING}.`
    );
  }
  return value;
}

export function parsePositiveIntId(raw: string): number {
  if (typeof raw !== 'string' || !POSITIVE_INT_RE.test(raw)) {
    throw new ValidationError('Invalid game ID.');
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ValidationError('Invalid game ID.');
  }
  return id;
}

export function parseListQuery(query: Record<string, unknown>): ListGamesFilter {
  const filter: ListGamesFilter = {};

  const rawSearch = readOptionalQueryString(query, 'search');
  if (rawSearch !== undefined) {
    const trimmed = rawSearch.trim();
    if (trimmed.length > MAX_SEARCH_LENGTH) {
      throw new ValidationError(`Search query must be at most ${MAX_SEARCH_LENGTH} characters.`);
    }
    if (trimmed.length > 0) {
      filter.search = trimmed;
    }
  }

  const rawSource = readOptionalQueryString(query, 'source');
  if (rawSource !== undefined && rawSource !== '') {
    if (!VALID_SOURCES.has(rawSource as GameSource)) {
      throw new ValidationError('Invalid source filter. Expected "chesscom" or "manual".');
    }
    filter.source = rawSource as GameSource;
  }

  const rawAnalyzed = readOptionalQueryString(query, 'analyzed');
  if (rawAnalyzed !== undefined && rawAnalyzed !== '') {
    if (rawAnalyzed !== 'true' && rawAnalyzed !== 'false') {
      throw new ValidationError('Invalid analyzed filter. Expected "true" or "false".');
    }
    filter.analyzed = rawAnalyzed;
  }

  const rawLimit = readOptionalQueryString(query, 'limit');
  if (rawLimit === undefined || rawLimit === '') {
    filter.limit = DEFAULT_LIST_LIMIT;
  } else {
    if (!POSITIVE_INT_RE.test(rawLimit)) {
      throw new ValidationError(`limit must be an integer between 1 and ${MAX_LIST_LIMIT}.`);
    }
    const parsedLimit = Number(rawLimit);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_LIST_LIMIT) {
      throw new ValidationError(`limit must be an integer between 1 and ${MAX_LIST_LIMIT}.`);
    }
    filter.limit = parsedLimit;
  }

  const rawCursor = readOptionalQueryString(query, 'cursor');
  if (rawCursor !== undefined && rawCursor !== '') {
    filter.cursor = decodeCursor(rawCursor);
  }

  return filter;
}

export function validateManualGameInput(body: unknown): ValidatedManualGameInput {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  let whitePlayer = 'White';
  if (body.whitePlayer !== undefined) {
    if (typeof body.whitePlayer !== 'string') {
      throw new ValidationError('whitePlayer must be a string.');
    }
    const trimmed = body.whitePlayer.trim();
    if (trimmed.length > MAX_PLAYER_NAME_LENGTH) {
      throw new ValidationError(
        `whitePlayer must be at most ${MAX_PLAYER_NAME_LENGTH} characters.`
      );
    }
    if (trimmed.length > 0) whitePlayer = trimmed;
  }

  let blackPlayer = 'Black';
  if (body.blackPlayer !== undefined) {
    if (typeof body.blackPlayer !== 'string') {
      throw new ValidationError('blackPlayer must be a string.');
    }
    const trimmed = body.blackPlayer.trim();
    if (trimmed.length > MAX_PLAYER_NAME_LENGTH) {
      throw new ValidationError(
        `blackPlayer must be at most ${MAX_PLAYER_NAME_LENGTH} characters.`
      );
    }
    if (trimmed.length > 0) blackPlayer = trimmed;
  }

  const whiteRating = parseOptionalRating(body.whiteRating, 'whiteRating');
  const blackRating = parseOptionalRating(body.blackRating, 'blackRating');

  if (typeof body.result !== 'string' || !VALID_RESULTS.has(body.result as GameResult)) {
    throw new ValidationError(
      'A completed game result (1-0, 0-1, or 1/2-1/2) is required before saving.'
    );
  }
  const result = body.result as GameResult;

  let timeControl: string | null = null;
  if (body.timeControl !== undefined && body.timeControl !== null) {
    if (typeof body.timeControl !== 'string') {
      throw new ValidationError('timeControl must be a string.');
    }
    const trimmed = body.timeControl.trim();
    if (trimmed.length > MAX_TIME_CONTROL_LENGTH) {
      throw new ValidationError(
        `timeControl must be at most ${MAX_TIME_CONTROL_LENGTH} characters.`
      );
    }
    timeControl = trimmed.length > 0 ? trimmed : null;
  }

  let playedAt: string;
  if (body.playedAt === undefined) {
    playedAt = new Date().toISOString();
  } else {
    if (typeof body.playedAt !== 'string') {
      throw new ValidationError('playedAt must be a valid ISO date string.');
    }
    const trimmed = body.playedAt.trim();
    if (trimmed.length === 0) {
      playedAt = new Date().toISOString();
    } else {
      if (trimmed.length > MAX_DATE_LENGTH) {
        throw new ValidationError('playedAt must be a valid ISO date string.');
      }
      const parsedDate = new Date(trimmed);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new ValidationError('playedAt must be a valid ISO date string.');
      }
      const year = parsedDate.getUTCFullYear();
      const maxYear = new Date().getUTCFullYear() + 1;
      if (year < 1900 || year > maxYear) {
        throw new ValidationError(`playedAt year must be between 1900 and ${maxYear}.`);
      }
      playedAt = parsedDate.toISOString();
    }
  }

  if (typeof body.pgn !== 'string') {
    throw new ValidationError('Please record at least one move or paste a valid PGN.');
  }
  const rawPgn = body.pgn.trim();
  const pgnBytes = Buffer.byteLength(rawPgn, 'utf8');
  if (pgnBytes < 1) {
    throw new ValidationError('Please record at least one move or paste a valid PGN.');
  }
  if (pgnBytes > MAX_PGN_BYTES) {
    throw new ValidationError(`PGN exceeds maximum size of ${MAX_PGN_BYTES} bytes.`);
  }

  const chess = new Chess();
  try {
    chess.loadPgn(rawPgn);
  } catch {
    throw new ValidationError(
      'Invalid PGN notation. Please check the moves and try again.'
    );
  }

  const plyCount = chess.history().length;
  if (plyCount === 0) {
    throw new ValidationError('A game must contain at least one legal move.');
  }
  if (plyCount > MAX_PLIES) {
    throw new ValidationError(`A game cannot exceed ${MAX_PLIES} half-moves.`);
  }

  return {
    whitePlayer,
    blackPlayer,
    whiteRating,
    blackRating,
    result,
    timeControl,
    playedAt,
    pgn: rawPgn,
  };
}

export function validateSyncChessComInput(body: unknown): ValidatedSyncChessComInput {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  if (typeof body.username !== 'string') {
    throw new ValidationError('Chess.com username is required.');
  }
  const username = body.username.trim();
  if (!USERNAME_RE.test(username)) {
    throw new ValidationError('Please enter a valid Chess.com username.');
  }

  const now = new Date();
  const maxYear = now.getFullYear() + 1;

  let year = now.getFullYear();
  if (body.year !== undefined) {
    if (!isFiniteInteger(body.year) || body.year < 2007 || body.year > maxYear) {
      throw new ValidationError('Please select a valid year and month.');
    }
    year = body.year;
  }

  let month = now.getMonth() + 1;
  if (body.month !== undefined) {
    if (!isFiniteInteger(body.month) || body.month < 1 || body.month > 12) {
      throw new ValidationError('Please select a valid year and month.');
    }
    month = body.month;
  }

  return { username, year, month };
}

export function validateAnalysisInput(body: unknown): SaveAnalysisInput {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  if (
    !isFiniteNumber(body.whiteAccuracy) ||
    body.whiteAccuracy < 0 ||
    body.whiteAccuracy > 100
  ) {
    throw new ValidationError('whiteAccuracy must be a finite number between 0 and 100.');
  }

  if (
    !isFiniteNumber(body.blackAccuracy) ||
    body.blackAccuracy < 0 ||
    body.blackAccuracy > 100
  ) {
    throw new ValidationError('blackAccuracy must be a finite number between 0 and 100.');
  }

  if (!Array.isArray(body.moves) || body.moves.length < 1 || body.moves.length > MAX_PLIES) {
    throw new ValidationError(`moves must be an array with 1 to ${MAX_PLIES} entries.`);
  }

  const seenPlies = new Set<number>();
  const moves: MoveAnalysisRecord[] = [];

  for (const rawMove of body.moves) {
    if (!isPlainObject(rawMove)) {
      throw new ValidationError('Invalid move analysis entry.');
    }

    const ply = rawMove.ply;
    if (!isFiniteInteger(ply) || ply < 1 || ply > MAX_PLIES) {
      throw new ValidationError(`Invalid move analysis ply: ${String(ply)}.`);
    }
    if (seenPlies.has(ply)) {
      throw new ValidationError(`Duplicate move analysis entry at ply ${ply}.`);
    }
    seenPlies.add(ply);

    const san = rawMove.san;
    if (typeof san !== 'string' || san.length < 1 || san.length > 16 || san.trim().length < 1) {
      throw new ValidationError(`Invalid SAN at ply ${ply}.`);
    }

    const uci = rawMove.uci;
    if (typeof uci !== 'string' || !UCI_RE.test(uci)) {
      throw new ValidationError(`Invalid UCI move at ply ${ply}.`);
    }

    const side = rawMove.side;
    if (side !== 'w' && side !== 'b') {
      throw new ValidationError(`Invalid side at ply ${ply}.`);
    }

    const classification = rawMove.classification;
    if (
      typeof classification !== 'string' ||
      !VALID_CLASSIFICATIONS.has(classification as MoveClassification)
    ) {
      throw new ValidationError(`Invalid move classification at ply ${ply}.`);
    }

    const evalCp = rawMove.eval_cp;
    if (evalCp !== null && (!isFiniteInteger(evalCp) || evalCp < -100_000 || evalCp > 100_000)) {
      throw new ValidationError(`Invalid eval_cp at ply ${ply}.`);
    }

    const evalMate = rawMove.eval_mate;
    if (evalMate !== null && (!isFiniteInteger(evalMate) || evalMate < -500 || evalMate > 500)) {
      throw new ValidationError(`Invalid eval_mate at ply ${ply}.`);
    }

    const winProbLoss = rawMove.win_prob_loss;
    if (!isFiniteNumber(winProbLoss) || winProbLoss < 0 || winProbLoss > 100) {
      throw new ValidationError(`Invalid win_prob_loss at ply ${ply}.`);
    }

    const accuracy = rawMove.accuracy;
    if (!isFiniteNumber(accuracy) || accuracy < 0 || accuracy > 100) {
      throw new ValidationError(`Invalid accuracy at ply ${ply}.`);
    }

    moves.push({
      ply,
      san,
      uci,
      side,
      classification: classification as MoveClassification,
      eval_cp: evalCp,
      eval_mate: evalMate,
      win_prob_loss: winProbLoss,
      accuracy,
    });
  }

  return {
    whiteAccuracy: body.whiteAccuracy,
    blackAccuracy: body.blackAccuracy,
    moves,
  };
}

export function validateAuthInput(body: unknown): {
  username: string;
  usernameLower: string;
  password: string;
} {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  if (typeof body.username !== 'string') {
    throw new ValidationError(
      'Username must be 3-32 characters (letters, numbers, _, or -).'
    );
  }
  const username = body.username.trim();
  if (!AUTH_USERNAME_RE.test(username)) {
    throw new ValidationError(
      'Username must be 3-32 characters (letters, numbers, _, or -).'
    );
  }

  if (
    typeof body.password !== 'string' ||
    body.password.length < 8 ||
    body.password.length > 128
  ) {
    throw new ValidationError('Password must be between 8 and 128 characters.');
  }

  return {
    username,
    usernameLower: username.toLowerCase(),
    password: body.password,
  };
}
