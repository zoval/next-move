import type { Request, RequestHandler } from 'express';
import {
  hashSessionToken,
  readSessionTokenFromHeader,
} from '../auth/session.js';
import type { AuthRepository, PublicUser } from '../types.js';
import { buildAllowedOriginSet } from './security.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function resolveSessionUser(
  db: AuthRepository,
  req: Request
): Promise<PublicUser | null> {
  const token = readSessionTokenFromHeader(req.headers.cookie);
  if (!token) {
    return null;
  }
  return await db.findSessionUser(hashSessionToken(token));
}

export function requireAuth(db: AuthRepository): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(resolveSessionUser(db, req))
      .then((user) => {
        if (!user) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        res.locals.user = user;
        next();
      })
      .catch((err: unknown) => {
        next(err);
      });
  };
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
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        res.status(403).json({ error: 'Cross-site request rejected.' });
        return;
      }
      next();
      return;
    }

    const host = req.get('host');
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
