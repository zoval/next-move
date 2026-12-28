import crypto from 'node:crypto';
import cors from 'cors';
import type { RequestHandler } from 'express';

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
];

// 'wasm-unsafe-eval' allows Stockfish WASM compilation in Web Workers without enabling JS 'unsafe-eval'.
const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export function requestIdAndLogging(isTest?: boolean): RequestHandler {
  const skipLogging = isTest ?? process.env.NODE_ENV === 'test';

  return (req, res, next) => {
    const requestId = crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const start = process.hrtime.bigint();
    res.on('finish', () => {
      if (skipLogging) return;
      const durationMs =
        Math.round((Number(process.hrtime.bigint() - start) / 1e6) * 100) / 100;
      const path = req.originalUrl.split('?')[0];
      console.log(
        JSON.stringify({
          level: 'info',
          requestId,
          method: req.method,
          path,
          status: res.statusCode,
          durationMs,
        })
      );
    });

    next();
  };
}

export function securityHeaders(isProduction: boolean): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', CSP_HEADER);
    if (isProduction) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }
    next();
  };
}

export function buildAllowedOriginSet(
  allowedOrigins?: string[],
  isProduction = false
): Set<string> {
  const rawOrigins =
    allowedOrigins ??
    (process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : []);

  // Drop wildcard '*' and 'null' origins to prevent sandboxed-iframe or file-origin bypasses.
  const sanitized = rawOrigins
    .map((origin) => origin.trim())
    .filter(
      (origin) =>
        origin.length > 0 && origin !== '*' && origin.toLowerCase() !== 'null'
    );

  const resolvedOrigins =
    sanitized.length > 0
      ? sanitized
      : isProduction
        ? []
        : DEFAULT_DEV_ORIGINS;

  return new Set(resolvedOrigins);
}

export function buildCorsMiddleware(
  allowedOrigins?: string[],
  isProduction = false
): RequestHandler {
  const allowSet = buildAllowedOriginSet(allowedOrigins, isProduction);

  return cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowSet.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 600,
  });
}
