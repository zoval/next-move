import type { Request, RequestHandler } from 'express';
import {
  hashSessionToken,
  readSessionTokenFromHeader,
} from '../auth/session.js';
import type { AuthRepository, AuthUser } from '../types.js';
import { asyncHandler } from './http.js';
import { buildAllowedOriginSet } from './security.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function resolveSessionUser(
  db: AuthRepository,
  req: Request
): Promise<AuthUser | null> {
  const token = readSessionTokenFromHeader(req.headers.cookie);
  if (!token) {
    return Promise.resolve(null);
  }
  return db.findSessionUser(hashSessionToken(token));
}

export function requireAuth(db: AuthRepository): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    const user = await resolveSessionUser(db, req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.locals.user = user;
    next();
  });
}

export function csrfOriginCheck(
  allowedOrigins?: string[],
  isProduction = false
): RequestHandler {
  const allowSet = buildAllowedOriginSet(allowedOrigins, isProduction);

  return (req, res, next) => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const origin = req.headers.origin;
    if (!origin) {
      // Block cross-site browser requests that omit Origin while allowing non-browser clients.
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        res.status(403).json({ error: 'Cross-site request rejected.' });
        return;
      }
      next();
      return;
    }

    const host = req.get('host');
    // Allow https://host in production when a TLS-terminating proxy forwards HTTP without TRUST_PROXY.
    const isSameOrigin =
      typeof host === 'string' &&
      host.length > 0 &&
      (origin === `${req.protocol}://${host}` ||
        (isProduction && origin === `https://${host}`));

    if (allowSet.has(origin) || isSameOrigin) {
      next();
      return;
    }

    res.status(403).json({ error: 'Cross-site request rejected.' });
  };
}
