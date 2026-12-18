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
    `SELECT id, name, email, pin_hash IS NOT NULL AS "hasPin", is_active AS "isActive"
     FROM users WHERE role = 'ADMIN' ORDER BY is_active DESC, name`,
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
      `UPDATE users SET email = $2, password_hash = $3 WHERE id = $1 AND role = 'ADMIN' AND is_active`,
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
    `UPDATE users SET email = NULL, password_hash = NULL WHERE id = $1 AND role = 'ADMIN'`,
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
