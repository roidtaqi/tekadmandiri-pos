import { z } from 'zod';
import { hashPassword } from './auth';
import type { Db } from './db';

/**
 * Akun admin untuk web. Admin yang sudah ada di kasir (masuk dengan PIN) bisa diberi email + password,
 * atau pemilik membuat akun admin khusus web. Hanya pemilik yang boleh mengatur ini.
 */

export interface AdminAccount {
  id: string;
  name: string;
  email: string | null;
  /** Punya PIN kasir (dibuat di aplikasi kasir). */
  hasPin: boolean;
  isActive: boolean;
  /** Terakhir masuk ke web, bila pernah. */
  lastLogin: string | null;
  /** Jumlah ajuan harga dari admin ini yang masih menunggu. */
  pendingRequests: number;
}

export const adminAccountBody = z.object({
  /** Admin kasir yang sudah ada. Kosong = buat akun admin baru khusus web. */
  userId: z.uuid().optional(),
  name: z.string().trim().min(1).max(60).optional(),
  email: z.email().max(200),
  password: z.string().min(8).max(200),
});

export class AccountError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function listAdmins(db: Db): Promise<AdminAccount[]> {
  const { rows } = await db.query<AdminAccount>(
    `SELECT u.id, u.name, u.email, u.pin_hash IS NOT NULL AS "hasPin", u.is_active AS "isActive",
       (SELECT max(s.created_at) FROM web_sessions s WHERE s.user_id = u.id) AS "lastLogin",
       (SELECT count(*)::int FROM price_change_requests r WHERE r.requested_by = u.id AND r.status = 'PENDING')
         AS "pendingRequests"
     FROM users u WHERE u.role = 'ADMIN' AND u.deleted_at IS NULL ORDER BY u.is_active DESC, u.name`,
  );
  return rows;
}

export async function saveAdminWebLogin(db: Db, body: z.infer<typeof adminAccountBody>, ownerId: string): Promise<AdminAccount> {
  const email = body.email.trim().toLowerCase();
  const taken = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
  if (taken.rows[0] && taken.rows[0].id !== body.userId) throw new AccountError('Email itu sudah dipakai akun lain.', 409);
  const hash = await hashPassword(body.password);
  let id = body.userId;
  if (id) {
    const updated = await db.query(
      `UPDATE users SET email = $2, password_hash = $3 WHERE id = $1 AND role = 'ADMIN' AND is_active AND deleted_at IS NULL`,
      [id, email, hash],
    );
    if (updated.rowCount === 0) throw new AccountError('Admin tidak ditemukan.', 404);
    // Password baru: sesi lama di HP/laptop lain keluar.
    await db.query(`DELETE FROM web_sessions WHERE user_id = $1`, [id]);
  } else {
    if (!body.name) throw new AccountError('Isi nama admin.');
    const created = await db.query<{ id: string }>(
      `INSERT INTO users (name, role, email, password_hash) VALUES ($1, 'ADMIN', $2, $3) RETURNING id`,
      [body.name, email, hash],
    );
    id = created.rows[0]!.id;
  }
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, after) VALUES ($1, 'SET_ADMIN_WEB_LOGIN', 'user', $2, $3)`,
    [ownerId, id, { email }],
  );
  return (await listAdmins(db)).find((admin) => admin.id === id)!;
}

/** Mencabut akses web admin: email dan password dihapus, semua sesinya keluar. PIN kasir tetap. */
export async function revokeAdminWebLogin(db: Db, id: string, ownerId: string): Promise<boolean> {
  const updated = await db.query(
    `UPDATE users SET email = NULL, password_hash = NULL WHERE id = $1 AND role = 'ADMIN' AND deleted_at IS NULL`,
    [id],
  );
  if (updated.rowCount === 0) return false;
  await db.query(`DELETE FROM web_sessions WHERE user_id = $1`, [id]);
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id) VALUES ($1, 'REVOKE_ADMIN_WEB_LOGIN', 'user', $2)`,
    [ownerId, id],
  );
  return true;
}

/**
 * Menghapus admin: tidak bisa masuk web maupun kasir (PC kasir menerima perubahan ini saat sinkron).
 * Baris tidak dihapus supaya riwayat shift, ajuan harga, dan log audit tetap bernama.
 * Admin kasir terakhir tidak boleh dihapus, karena PC kasir baru butuh admin.
 */
export async function deleteAdmin(db: Db, id: string, ownerId: string): Promise<'ok' | 'not-found' | 'last-kasir-admin'> {
  const { rows } = await db.query<{ has_pin: boolean; others: number }>(
    `SELECT u.pin_hash IS NOT NULL AS has_pin,
       (SELECT count(*)::int FROM users o
        WHERE o.role = 'ADMIN' AND o.is_active AND o.deleted_at IS NULL AND o.pin_hash IS NOT NULL AND o.id <> u.id) AS others
     FROM users u WHERE u.id = $1 AND u.role = 'ADMIN' AND u.deleted_at IS NULL`,
    [id],
  );
  const admin = rows[0];
  if (!admin) return 'not-found';
  if (admin.has_pin && admin.others === 0) return 'last-kasir-admin';
  await db.query(
    `UPDATE users SET is_active = FALSE, deleted_at = now(), email = NULL, password_hash = NULL WHERE id = $1`,
    [id],
  );
  await db.query(`DELETE FROM web_sessions WHERE user_id = $1`, [id]);
  await db.query(`DELETE FROM push_subscriptions WHERE user_id = $1`, [id]);
  await db.query(`INSERT INTO audit_log (user_id, action, entity, entity_id) VALUES ($1, 'DELETE_ADMIN', 'user', $2)`, [
    ownerId,
    id,
  ]);
  return 'ok';
}

/** Karyawan kasir (masuk aplikasi kasir dengan PIN), untuk halaman Karyawan Kasir di web pemilik. */
export interface KasirAccount {
  id: string;
  name: string;
  /** Shift terakhir dibuka, bila pernah. */
  lastShift: string | null;
  /** Sedang memegang shift yang belum ditutup. */
  shiftOpen: boolean;
}

export async function listKasir(db: Db): Promise<KasirAccount[]> {
  const { rows } = await db.query<KasirAccount>(
    `SELECT u.id, u.name,
       (SELECT max(s.opened_at) FROM shifts s WHERE s.cashier_id = u.id) AS "lastShift",
       EXISTS (SELECT 1 FROM shifts s WHERE s.cashier_id = u.id AND s.closed_at IS NULL) AS "shiftOpen"
     FROM users u WHERE u.role = 'KASIR' AND u.is_active AND u.deleted_at IS NULL ORDER BY lower(u.name)`,
  );
  return rows;
}

/**
 * Menghapus karyawan kasir: PIN-nya tidak bisa dipakai lagi di PC kasir mana pun (PC kasir menerima
 * perubahan ini saat sinkron, paling lama 5 menit). Baris tidak dihapus supaya riwayat penjualan dan
 * shift tetap bernama. Kasir yang masih memegang shift harus menutup shift dulu.
 */
export async function deleteKasir(db: Db, id: string, ownerId: string): Promise<'ok' | 'not-found' | 'shift-open'> {
  const { rows } = await db.query<{ shift_open: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM shifts s WHERE s.cashier_id = u.id AND s.closed_at IS NULL) AS shift_open
     FROM users u WHERE u.id = $1 AND u.role = 'KASIR' AND u.deleted_at IS NULL`,
    [id],
  );
  const kasir = rows[0];
  if (!kasir) return 'not-found';
  if (kasir.shift_open) return 'shift-open';
  await db.query(`UPDATE users SET is_active = FALSE, deleted_at = now() WHERE id = $1`, [id]);
  await db.query(`INSERT INTO audit_log (user_id, action, entity, entity_id) VALUES ($1, 'DELETE_KASIR', 'user', $2)`, [
    ownerId,
    id,
  ]);
  return 'ok';
}
