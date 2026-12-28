import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'nm_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_COOKIE_PAIRS = 50;

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseCookieHeader(
  cookieHeader: string | undefined
): Record<string, string> {
  // Null-prototype map and reserved-key guard block prototype pollution; MAX_COOKIE_PAIRS caps header bombs.
  const result: Record<string, string> = Object.create(null);
  if (!cookieHeader) {
    return result;
  }

  const pairs = cookieHeader.split(';');
  let processed = 0;
  for (const pair of pairs) {
    if (processed >= MAX_COOKIE_PAIRS) {
      break;
    }
    processed += 1;

    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }

    const key = pair.slice(0, eqIdx).trim();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }

    // Keep the first matching cookie (RFC 6265 precedence) to block cookie-shadowing fixation.
    if (key in result) {
      continue;
    }

    const rawValue = pair.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      continue;
    }
  }

  return result;
}

export function readSessionTokenFromHeader(
  cookieHeader: string | undefined
): string | null {
  const cookies = parseCookieHeader(cookieHeader);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || !SESSION_TOKEN_RE.test(token)) return null;
  return token;
}

export function serializeSessionCookie(token: string, isProduction: boolean): string {
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}`;
  return isProduction ? `${base}; Secure` : base;
}

export function serializeClearSessionCookie(isProduction: boolean): string {
  const base = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  return isProduction ? `${base}; Secure` : base;
}
