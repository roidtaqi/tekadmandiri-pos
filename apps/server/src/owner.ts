// Membuat akun pemilik untuk web: npm run owner -w @tm/server (atau tmpos-pemilik di VPS).
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { upsertOwner } from './auth';
import { createPool } from './db';
import { migrate } from './migrate';

// Baca baris satu per satu (juga bekerja bila jawaban dikirim lewat pipa).
const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
async function ask(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  const next = await lines.next();
  return next.done ? '' : next.value;
}
const name = (await ask('Nama pemilik: ')).trim();
const email = (await ask('Email untuk masuk: ')).trim();
// Sembunyikan ketikan password di layar (hanya bila diketik langsung di terminal).
const hide = process.stdin.isTTY;
if (hide) spawnSync('stty', ['-echo'], { stdio: 'inherit' });
const password = await ask('Password (minimal 8 huruf, tidak tampil saat diketik): ');
if (hide) {
  spawnSync('stty', ['echo'], { stdio: 'inherit' });
  process.stdout.write('\n');
}
rl.close();

const db = createPool();
try {
  await migrate(db);
  await upsertOwner(db, name || 'Pemilik', email, password);
  console.log(`Akun pemilik ${email} siap. Masuk di alamat server lewat browser HP.`);
} catch (error) {
  console.error(`Gagal: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
