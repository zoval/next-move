import { NextMoveDB } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT ?? 3001);
const db = new NextMoveDB(process.env.NEXTMOVE_DB_PATH);
const app = createApp(db);

app.listen(PORT, () => {
  console.log(`Next Move API running on http://localhost:${PORT}`);
});
