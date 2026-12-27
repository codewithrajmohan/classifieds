// npm run backup -- [folder]     saves a file there (default: the current folder)
// npm run -s backup -- -         writes the backup to standard output instead
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { backupName, writeBackup } from '../backup.js';

const target = process.argv[2] || '.';
const file = path.resolve(target, backupName());
try {
  if (target === '-') await writeBackup(process.stdout);
  else {
    await writeBackup(createWriteStream(`${file}.part`, { mode: 0o600 }));
    await rename(`${file}.part`, file);
    console.log(`Backup saved to ${file}`);
  }
} catch (err) {
  if (target !== '-') await rm(`${file}.part`, { force: true });
  console.error('Backup failed:', err.message);
  process.exitCode = 1;
}
