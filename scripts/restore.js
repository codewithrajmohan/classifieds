// npm run restore < backup.tar.gz     (stop the site first)
// Checks the backup, then swaps it in. Nothing is deleted: the current data is moved aside.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

const data = config.dataDir;
await fs.mkdir(data, { recursive: true });
const incoming = await fs.mkdtemp(path.join(data, 'incoming-'));
try {
  const tar = spawn('tar', ['-xz', '-C', incoming], { stdio: ['inherit', 'ignore', 'inherit'] });
  const [code] = await once(tar, 'close');
  if (code !== 0 || !existsSync(path.join(incoming, 'app.db')) || !existsSync(path.join(incoming, 'uploads')))
    throw new Error('this is not a complete backup file');
  const db = new DatabaseSync(path.join(incoming, 'app.db'));
  const { integrity_check: result } = db.prepare('PRAGMA integrity_check').get();
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM posts').get();
  db.close();
  if (result !== 'ok') throw new Error('the database in this backup is damaged');

  const old = path.join(data, `replaced-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`);
  await fs.mkdir(old);
  for (const name of ['app.db', 'app.db-wal', 'app.db-shm', 'uploads'])
    if (existsSync(path.join(data, name))) await fs.rename(path.join(data, name), path.join(old, name));
  for (const name of ['app.db', 'uploads']) await fs.rename(path.join(incoming, name), path.join(data, name));
  await fs.rmdir(incoming).catch(() => {}); // only succeeds if empty
  console.log(`Restored ${n} posts. The previous data is in ${old}`);
} catch (err) {
  console.error(`Restore failed: ${err.message}. Unpacked files are in ${incoming}`);
  process.exitCode = 1;
}
