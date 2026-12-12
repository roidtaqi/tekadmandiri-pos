import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** Masa berlaku sesi web: 30 hari, supaya pemilik tidak sering masuk ulang di HP. */
export const SESSION_DAYS = 30;
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60_000;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [kind, saltHex, hashHex] = (stored ?? '').split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface WebUser {
  id: string;
  name: string;
  role: 'PEMILIK' | 'ADMIN';
}

/** Membuat atau memperbarui akun pemilik (dipakai skrip tmpos-pemilik di VPS). */
export async function upsertOwner(db: Db, name: string, email: string, password: string): Promise<void> {
  if (password.length < 8) throw new Error('Password minimal 8 huruf.');
  const hash = await hashPassword(password);
  await db.query(
    `INSERT INTO users (name, role, email, password_hash) VALUES ($1, 'PEMILIK', lower($2), $3)
     ON CONFLICT (email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash, is_active = TRUE`,
    [name.trim(), email.trim(), hash],
  );
}

/** Penjaga tebak-tebakan password: 5 kali salah, email dikunci 5 menit. */
export class LoginGuard {
  private failures = new Map<string, { count: number; until: number }>();

  locked(email: string, now = Date.now()): boolean {
    const entry = this.failures.get(email);
    return !!entry && entry.count >= MAX_FAILURES && entry.until > now;
  }

  fail(email: string, now = Date.now()): void {
    const entry = this.failures.get(email);
    const count = entry && entry.until > now ? entry.count + 1 : 1;
    this.failures.set(email, { count, until: now + LOCK_MS });
  }

  reset(email: string): void {
    this.failures.delete(email);
  }
}

export async function login(
  db: Db,
  guard: LoginGuard,
  email: string,
  password: string,
): Promise<{ token: string; user: WebUser } | 'locked' | 'wrong'> {
  const key = email.trim().toLowerCase();
  if (guard.locked(key)) return 'locked';
  const { rows } = await db.query<WebUser & { password_hash: string | null }>(
    `SELECT id, name, role, password_hash FROM users
     WHERE email = $1 AND is_active AND role IN ('PEMILIK', 'ADMIN')`,
    [key],
  );
  const user = rows[0];
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    guard.fail(key);
    return 'wrong';
  }
  guard.reset(key);
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO web_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [tokenHash(token), user.id, SESSION_DAYS],
  );
  return { token, user: { id: user.id, name: user.name, role: user.role } };
}

export async function sessionUser(db: Db, token: string): Promise<WebUser | null> {
  if (!token) return null;
  const { rows } = await db.query<WebUser>(
    `SELECT u.id, u.name, u.role FROM web_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active`,
    [tokenHash(token)],
  );
  return rows[0] ?? null;
}

export async function logout(db: Db, token: string): Promise<void> {
  await db.query('DELETE FROM web_sessions WHERE token_hash = $1', [tokenHash(token)]);
}
