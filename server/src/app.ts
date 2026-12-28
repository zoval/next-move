import fs from 'node:fs';
import path from 'node:path';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { csrfOriginCheck, requireAuth } from './middleware/auth.js';
import { asyncHandler, hasHttpStatusCode } from './middleware/http.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import {
  buildCorsMiddleware,
  requestIdAndLogging,
  securityHeaders,
} from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createGamesRouter } from './routes/games.js';
import type { AppRepository } from './types.js';

export interface CreateAppOptions {
  corsOrigins?: string[];
  isProduction?: boolean;
  trustProxy?: number | string | string[];
  rateLimits?: {
    enabled?: boolean;
    windowMs?: number;
    generalMax?: number;
    writeMax?: number;
    syncMax?: number;
    authWindowMs?: number;
    authMax?: number;
  };
}

export function createApp(
  db: AppRepository,
  options: CreateAppOptions = {}
): express.Express {
  const app = express();
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  if (options.trustProxy !== undefined) {
    app.set('trust proxy', options.trustProxy);
  }
  app.use(requestIdAndLogging());
  app.use(securityHeaders(isProduction));
  app.use(buildCorsMiddleware(options.corsOrigins, isProduction));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', csrfOriginCheck(options.corsOrigins, isProduction));

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      try {
        const ok = await db.ping();
        if (!ok) {
          res.status(503).json({ status: 'degraded', app: 'Next Move', db: 'error' });
          return;
        }
        res.status(200).json({ status: 'ok', app: 'Next Move', db: 'ok' });
      } catch {
        res.status(503).json({ status: 'degraded', app: 'Next Move', db: 'error' });
      }
    })
  );

  if (options.rateLimits?.enabled !== false) {
    const windowMs = options.rateLimits?.windowMs ?? 60_000;
    const generalMax = options.rateLimits?.generalMax ?? 120;
    app.use(
      '/api',
      createRateLimiter({ windowMs, max: generalMax, keyPrefix: 'api' })
    );
  }

  app.use(
    '/api/auth',
    createAuthRouter(db, { isProduction, rateLimits: options.rateLimits })
  );
  app.use(
    '/api/games',
    requireAuth(db),
    createGamesRouter(db, { rateLimits: options.rateLimits })
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const clientDistPath = path.resolve(import.meta.dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(clientDistPath)) {
    const immutableStaticOptions = {
      maxAge: '365d',
      immutable: true,
      setHeaders: (res: Response) => {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    };

    app.use(
      '/assets',
      express.static(path.join(clientDistPath, 'assets'), immutableStaticOptions)
    );
    app.use(
      '/stockfish',
      express.static(path.join(clientDistPath, 'stockfish'), immutableStaticOptions)
    );
    // Return 404 for missing hashed assets or WASM files instead of falling through to SPA index.html.
    app.use(['/assets', '/stockfish'], (_req, res) => {
      res.status(404).end();
    });

    app.use(
      express.static(clientDistPath, {
        index: false,
        setHeaders: (res: Response, filePath: string) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const typedErr = err as { type?: string; status?: number };
    if (
      (err instanceof SyntaxError && typedErr?.status === 400) ||
      typedErr?.type === 'entity.parse.failed'
    ) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }

    if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }

    if (hasHttpStatusCode(err)) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }

    if (process.env.NODE_ENV !== 'test') {
      console.error(
        JSON.stringify({
          level: 'error',
          requestId: res.locals.requestId,
          message: err instanceof Error ? err.message : 'Unknown error',
        })
      );
    }

    res.status(500).json({
      error: 'Internal server error.',
      requestId: res.locals.requestId,
    });
  });

  return app;
}
