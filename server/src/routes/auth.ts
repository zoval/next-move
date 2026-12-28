import crypto from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import {
  dummyVerifyPassword,
  hashPassword,
  verifyPassword,
} from '../auth/password.js';
import {
  SESSION_TTL_MS,
  generateSessionToken,
  hashSessionToken,
  readSessionTokenFromHeader,
  serializeClearSessionCookie,
  serializeSessionCookie,
} from '../auth/session.js';
import { resolveSessionUser } from '../middleware/auth.js';
import { asyncHandler, noopMiddleware } from '../middleware/http.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import type { AuthRepository } from '../types.js';
import { validateAuthInput } from '../validation.js';

export interface AuthRouterOptions {
  isProduction?: boolean;
  rateLimits?: {
    enabled?: boolean;
    authWindowMs?: number;
    authMax?: number;
  };
}

async function issueUserSession(
  db: AuthRepository,
  req: Request,
  res: Response,
  userId: string,
  isProduction: boolean
): Promise<void> {
  // Revoke any pre-existing session cookie before rotation to prevent fixation and orphaned rows.
  const oldToken = readSessionTokenFromHeader(req.headers.cookie);
  if (oldToken) {
    await db.deleteSession(hashSessionToken(oldToken));
  }

  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await db.createSession({
    tokenHash: hashSessionToken(token),
    userId,
    expiresAt,
  });

  res.setHeader('Set-Cookie', serializeSessionCookie(token, isProduction));
}

export function createAuthRouter(
  db: AuthRepository,
  options: AuthRouterOptions = {}
): Router {
  const router = Router();
  const isProduction =
    options.isProduction ?? process.env.NODE_ENV === 'production';

  const authLimiter =
    options.rateLimits?.enabled !== false
      ? createRateLimiter({
          windowMs: options.rateLimits?.authWindowMs ?? 15 * 60_000,
          max: options.rateLimits?.authMax ?? 10,
          keyPrefix: 'auth',
        })
      : noopMiddleware;

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      const user = await resolveSessionUser(db, req);
      res.status(200).json({ user: user ?? null });
    })
  );

  router.post(
    '/register',
    authLimiter,
    express.json({ limit: '4kb' }),
    asyncHandler(async (req, res) => {
      const { username, usernameLower, password } = validateAuthInput(req.body);
      const passwordHash = await hashPassword(password);
      const user = await db.createUser({
        id: crypto.randomUUID(),
        username,
        usernameLower,
        passwordHash,
      });

      if (!user) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }

      await issueUserSession(db, req, res, user.id, isProduction);
      res.status(201).json({ user });
    })
  );

  router.post(
    '/login',
    authLimiter,
    express.json({ limit: '4kb' }),
    asyncHandler(async (req, res) => {
      const { usernameLower, password } = validateAuthInput(req.body);
      const existing = await db.findUserByUsername(usernameLower);

      if (!existing || existing.password_hash === '!disabled') {
        await dummyVerifyPassword(password);
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      const valid = await verifyPassword(password, existing.password_hash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      await issueUserSession(db, req, res, existing.id, isProduction);
      res.status(200).json({
        user: {
          id: existing.id,
          username: existing.username,
          created_at: existing.created_at,
        },
      });
    })
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const token = readSessionTokenFromHeader(req.headers.cookie);
      if (token) {
        await db.deleteSession(hashSessionToken(token));
      }

      res.setHeader('Set-Cookie', serializeClearSessionCookie(isProduction));
      res.status(200).json({ loggedOut: true });
    })
  );

  return router;
}
