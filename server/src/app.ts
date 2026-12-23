import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import type { NextMoveDB } from './db.js';
import { createGamesRouter } from './routes/games.js';

export function createApp(db: NextMoveDB): express.Express {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'Next Move' });
  });

  app.use('/api/games', createGamesRouter(db));

  // Serve built client assets in production
  const clientDistPath = path.resolve(process.cwd(), '..', 'client', 'dist');
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  return app;
}
