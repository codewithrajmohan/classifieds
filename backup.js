import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import { db } from './db.js';

/** Writes a .tar.gz of the database and photos. Safe while the app is running. */
export async function writeBackup(output) {
  const dir = await fs.mkdtemp(path.join(config.dataDir, 'backup-'));
  try {
    const copy = path.join(dir, 'app.db');
    db.prepare('VACUUM INTO ?').run(copy);
    // Logins and emailed links have no place in a file that gets passed around.
    const clean = new DatabaseSync(copy);
    clean.exec('DELETE FROM sessions; DELETE FROM email_tokens; VACUUM;');
    clean.close();
    const tar = spawn('tar', ['-cz', '-C', dir, 'app.db', '-C', config.dataDir, 'uploads'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const closed = once(tar, 'close');
    closed.catch(() => {});
    await pipeline(tar.stdout, async function* (chunks) {
      yield* chunks;
      // Checked before the output is finished, so a failed backup never looks complete.
      // tar exits with 1 when a photo was deleted meanwhile, which is harmless.
      const [code] = await closed;
      if (code !== 0 && code !== 1) throw new Error(`tar failed (${code})`);
    }, output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export const backupName = () => `classifieds-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.tar.gz`;
