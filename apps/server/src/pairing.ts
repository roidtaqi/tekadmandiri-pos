import { createHash, randomInt } from 'node:crypto';
import { z } from 'zod';
import { withTransaction, type Db } from './db';

/** Kode sambung berlaku sekian menit. */
export const PAIRING_MINUTES = 10;
/** Tebakan salah sebanyak ini membuat semua kode yang masih berlaku hangus. */
export const MAX_PAIRING_FAILURES = 5;

export const pairBody = z.object({ code: z.string().trim().regex(/^\d{6}$/) });

export interface KasirUser {
  id: string;
  name: string;
  role: 'KASIR' | 'ADMIN';
  pinHash: string;
  isActive: boolean;
  createdAt: string;
}

export interface Paired {
  deviceKey: string;
  pcNumber: number;
  users: KasirUser[];
}

function hashCode(code: string): string {
  return createHash('sha256').update(`pasang-kasir:${code}`).digest('hex');
}

/** Membuat kode 6 angka untuk memasang PC kasir baru. */
export async function createPairingCode(db: Db, createdBy: string): Promise<{ code: string; expiresAt: string }> {
  // Kode lama yang belum dipakai dihapus: hanya satu kode berlaku pada satu waktu.
  await db.query('DELETE FROM kasir_pairing_codes WHERE used_at IS NULL');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const { rows } = await db.query<{ expires_at: Date }>(
    `INSERT INTO kasir_pairing_codes (code_hash, created_by, expires_at)
     VALUES ($1, $2, now() + make_interval(mins => $3)) RETURNING expires_at`,
    [hashCode(code), createdBy, PAIRING_MINUTES],
  );
  return { code, expiresAt: rows[0]!.expires_at.toISOString() };
}

/** Akun kasir/admin dari PC kasir, lengkap dengan hash PIN, untuk PC kasir lain. */
export async function kasirUsers(db: Db): Promise<KasirUser[]> {
  const { rows } = await db.query<{
    id: string;
    name: string;
    role: 'KASIR' | 'ADMIN';
    pin_hash: string;
    is_active: boolean;
    created_at: Date;
  }>(
    `SELECT id, name, role, pin_hash, is_active, created_at FROM users
     WHERE role IN ('KASIR', 'ADMIN') AND pin_hash IS NOT NULL ORDER BY created_at`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    pinHash: r.pin_hash,
    isActive: r.is_active,
    createdAt: r.created_at.toISOString(),
  }));
}

/**
 * Menukar kode dengan kunci perangkat, nomor PC, dan daftar akun.
 * null bila kode salah, kedaluwarsa, sudah dipakai, atau sudah terlalu sering ditebak.
 */
export async function pairWithCode(db: Db, code: string, deviceKey: string): Promise<Paired | null> {
  const pcNumber = await withTransaction(db, async (client) => {
    const found = await client.query<{ code_hash: string }>(
      `SELECT code_hash FROM kasir_pairing_codes
       WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() AND failed_attempts < $2
       FOR UPDATE`,
      [hashCode(code), MAX_PAIRING_FAILURES],
    );
    if (found.rowCount === 0) {
      await client.query(
        `UPDATE kasir_pairing_codes SET failed_attempts = failed_attempts + 1
         WHERE used_at IS NULL AND expires_at > now()`,
      );
      return null;
    }
    const next = await client.query<{ number: number }>(
      `INSERT INTO kasir_pcs (number) SELECT GREATEST(1, COALESCE(MAX(number), 1)) + 1 FROM kasir_pcs RETURNING number`,
    );
    const number = next.rows[0]!.number;
    await client.query('UPDATE kasir_pairing_codes SET used_at = now(), pc_number = $2 WHERE code_hash = $1', [
      hashCode(code),
      number,
    ]);
    return number;
  });
  if (pcNumber === null) return null;
  return { deviceKey, pcNumber, users: await kasirUsers(db) };
}
