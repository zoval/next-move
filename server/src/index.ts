import { NextMoveDB } from './db.js';
import { createApp } from './app.js';

function resolvePort(raw: string | undefined): number {
  const parsed = Number(raw ?? 3001);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return 3001;
  }
  return parsed;
}

function resolveTrustProxy(raw: string | undefined): number | string[] | undefined {
  // Reject boolean strings because Express trust proxy=true trusts spoofed X-Forwarded-For headers.
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === 'true' || trimmed === 'false') {
    return undefined;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  const list = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return list.length > 0 ? list : undefined;
}

const PORT = resolvePort(process.env.PORT);
const HOST = process.env.HOST ?? '127.0.0.1';
const trustProxy = resolveTrustProxy(process.env.TRUST_PROXY);
const db = new NextMoveDB(process.env.NEXTMOVE_DB_PATH);
const app = createApp(db, { trustProxy });

const SESSION_PURGE_INTERVAL_MS = 60 * 60 * 1000;
const sessionPurgeTimer = setInterval(() => {
  void db.purgeExpiredSessions().catch(() => {});
}, SESSION_PURGE_INTERVAL_MS);
sessionPurgeTimer.unref();

const server = app.listen(PORT, HOST, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      message: `Next Move API running on http://${HOST}:${PORT}`,
      host: HOST,
      port: PORT,
    })
  );
});

server.on('error', (err) => {
  console.error(
    JSON.stringify({
      level: 'error',
      msg: 'server_error',
      error: err.message,
    })
  );
  process.exit(1);
});

// Exceed typical 60s proxy idle timeouts, and keep headersTimeout above keepAliveTimeout to avoid socket races.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 30_000;

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(sessionPurgeTimer);

  console.log(
    JSON.stringify({
      level: 'info',
      message: `Received ${signal}, shutting down gracefully.`,
      signal,
    })
  );

  const forceExitTimer = setTimeout(() => {
    console.error(
      JSON.stringify({
        level: 'error',
        message: 'Forced shutdown after timeout.',
        signal,
      })
    );
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(async (err) => {
    try {
      await db.close();
    } catch (closeErr) {
      console.error(
        JSON.stringify({
          level: 'error',
          message:
            closeErr instanceof Error
              ? closeErr.message
              : 'Failed to close database cleanly.',
        })
      );
      process.exit(1);
      return;
    } finally {
      clearTimeout(forceExitTimer);
    }
    process.exit(err ? 1 : 0);
  });
  server.closeIdleConnections?.();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
