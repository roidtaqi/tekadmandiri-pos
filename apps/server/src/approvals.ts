import { changedUnits, describePriceChange, sameTiers, type UnitPrices } from '@tm/core';
import type pg from 'pg';
import { z } from 'zod';
import { withTransaction, type Db } from './db';
import type { PushMessage } from './push';

/**
 * Persetujuan harga (PRD): harga yang diubah admin tidak langsung berlaku.
 * Ajuan disimpan di price_change_requests; kasir tetap memakai harga lama di price_tiers
 * sampai pemilik menyetujui lewat web. Harga dari pemilik sendiri langsung berlaku.
 */

type Client = pg.PoolClient | Db;

/** Harga yang berlaku sekarang untuk semua satuan sebuah barang. */
export async function currentPrices(client: Client, productId: string): Promise<UnitPrices[]> {
  const { rows } = await client.query<UnitPrices>(
    `SELECT u.id AS "unitId", u.name AS unit, u.contents,
       COALESCE((
         SELECT json_agg(json_build_object('minQty', t.min_qty, 'price', t.price) ORDER BY t.min_qty)
         FROM price_tiers t WHERE t.unit_id = u.id
       ), '[]'::json) AS tiers
     FROM product_units u WHERE u.product_id = $1 ORDER BY u.contents, u.sort`,
    [productId],
  );
  return rows.map((row) => ({ ...row, tiers: row.tiers.map((t) => ({ minQty: t.minQty, price: Number(t.price) })) }));
}

/** Ajuan yang menunggu untuk barang ini (bila ada) ditandai tergantikan. */
export async function replacePending(client: Client, productId: string): Promise<void> {
  await client.query(
    `UPDATE price_change_requests SET status = 'REPLACED', decided_at = now()
     WHERE product_id = $1 AND status = 'PENDING'`,
    [productId],
  );
}

/**
 * Admin mengajukan harga baru. Hanya satuan yang harganya berbeda dari harga sekarang yang disimpan.
 * Ajuan lama untuk barang yang sama digantikan. Mengembalikan ringkasan untuk notifikasi,
 * atau null bila tidak ada harga yang berubah.
 */
export async function requestPriceChange(
  client: pg.PoolClient,
  productId: string,
  userId: string,
  next: UnitPrices[],
): Promise<{ id: string; summary: string } | null> {
  const current = await currentPrices(client, productId);
  // Hanya satuan milik barang ini yang boleh diajukan.
  const changed = changedUnits(
    current,
    next.filter((unit) => current.some((c) => c.unitId === unit.unitId)),
  );
  // Ajuan yang sama persis dengan yang sedang menunggu (misalnya admin hanya mengubah nama barang)
  // dibiarkan, supaya pemilik tidak dikabari dua kali.
  const waiting = await client.query<{ new_prices: UnitPrices[] }>(
    `SELECT new_prices FROM price_change_requests WHERE product_id = $1 AND status = 'PENDING'`,
    [productId],
  );
  const same = waiting.rows[0]?.new_prices;
  if (
    same &&
    same.length === changed.length &&
    changed.every((unit) => same.some((s) => s.unitId === unit.unitId && sameTiers(s.tiers, unit.tiers)))
  ) {
    return null;
  }
  await replacePending(client, productId);
  if (changed.length === 0) return null;
  const before = current.filter((c) => changed.some((unit) => unit.unitId === c.unitId));
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO price_change_requests (product_id, requested_by, new_prices, old_prices)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [productId, userId, JSON.stringify(changed), JSON.stringify(before)],
  );
  const id = rows[0]!.id;
  await client.query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
     VALUES ($1, 'REQUEST_PRICE', 'product', $2, $3, $4)`,
    [userId, productId, JSON.stringify(before), JSON.stringify(changed)],
  );
  return { id, summary: describePriceChange(before, changed) };
}

export interface ApprovalRow {
  id: string;
  productId: string;
  code: string;
  name: string;
  cost: number;
  requestedBy: string;
  createdAt: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REPLACED';
  decidedBy: string | null;
  decidedAt: string | null;
  /** Harga yang diajukan. */
  next: UnitPrices[];
  /** Harga saat diajukan (untuk riwayat) dan harga yang berlaku sekarang (untuk yang menunggu). */
  before: UnitPrices[];
  current: UnitPrices[];
}

export const listApprovalsQuery = z.object({ status: z.enum(['menunggu', 'riwayat']).default('menunggu') });

export async function listApprovals(db: Db, status: 'menunggu' | 'riwayat'): Promise<{ requests: ApprovalRow[]; pending: number }> {
  const { rows } = await db.query<Omit<ApprovalRow, 'current'>>(
    `SELECT r.id, r.product_id AS "productId", p.code, p.name, p.avg_cost AS cost,
       ru.name AS "requestedBy", r.created_at AS "createdAt", r.status,
       du.name AS "decidedBy", r.decided_at AS "decidedAt",
       r.new_prices AS next, r.old_prices AS before
     FROM price_change_requests r
     JOIN products p ON p.id = r.product_id
     JOIN users ru ON ru.id = r.requested_by
     LEFT JOIN users du ON du.id = r.decided_by
     WHERE ${status === 'menunggu' ? `r.status = 'PENDING'` : `r.status <> 'PENDING'`}
     ORDER BY ${status === 'menunggu' ? 'r.created_at' : 'r.decided_at DESC NULLS LAST'}
     LIMIT 200`,
  );
  const requests = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      current: status === 'menunggu' ? await currentPrices(db, row.productId) : row.before,
    })),
  );
  return { requests, pending: await pendingCount(db) };
}

export async function pendingCount(db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM price_change_requests WHERE status = 'PENDING'`);
  return rows[0]!.n;
}

/** Menerapkan harga yang disetujui ke price_tiers. Satuan yang sudah dihapus dilewati. */
async function applyPrices(client: pg.PoolClient, productId: string, next: UnitPrices[]): Promise<void> {
  for (const unit of next) {
    const owned = await client.query(`SELECT 1 FROM product_units WHERE id = $1 AND product_id = $2`, [
      unit.unitId,
      productId,
    ]);
    if (owned.rowCount === 0) continue;
    await client.query(`DELETE FROM price_tiers WHERE unit_id = $1`, [unit.unitId]);
    for (const tier of unit.tiers) {
      await client.query(`INSERT INTO price_tiers (unit_id, min_qty, price) VALUES ($1, $2, $3)`, [
        unit.unitId,
        tier.minQty,
        tier.price,
      ]);
    }
  }
  await client.query(`UPDATE products SET updated_at = now() WHERE id = $1`, [productId]);
}

/**
 * Pemilik menyetujui atau menolak ajuan. `ids` kosong = semua yang menunggu.
 * Mengembalikan jumlah ajuan yang diputuskan (yang sudah diputuskan sebelumnya dilewati).
 */
export async function decideApprovals(db: Db, ownerId: string, approve: boolean, ids: string[] | 'semua'): Promise<number> {
  return withTransaction(db, async (client) => {
    const { rows } = await client.query<{ id: string; product_id: string; new_prices: UnitPrices[]; requested_by: string }>(
      `SELECT id, product_id, new_prices, requested_by FROM price_change_requests
       WHERE status = 'PENDING' AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))
       ORDER BY created_at FOR UPDATE`,
      [ids === 'semua' ? null : ids],
    );
    for (const request of rows) {
      const before = approve ? await currentPrices(client, request.product_id) : null;
      if (approve) await applyPrices(client, request.product_id, request.new_prices);
      await client.query(
        `UPDATE price_change_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`,
        [request.id, approve ? 'APPROVED' : 'REJECTED', ownerId],
      );
      await client.query(
        `INSERT INTO audit_log (user_id, approved_by, action, entity, entity_id, before, after)
         VALUES ($1, $2, $3, 'product', $4, $5, $6)`,
        [
          request.requested_by,
          ownerId,
          approve ? 'APPROVE_PRICE' : 'REJECT_PRICE',
          request.product_id,
          before ? JSON.stringify(before) : null,
          JSON.stringify(request.new_prices),
        ],
      );
    }
    return rows.length;
  });
}

export const decideBody = z.object({ ids: z.union([z.array(z.uuid()).min(1).max(20_000), z.literal('semua')]) });

/** Isi notifikasi HP untuk pemilik setelah admin mengajukan harga. */
export function approvalMessage(
  made: { name: string; summary: string }[],
  requestedBy: string,
  pendingTotal: number,
): PushMessage | null {
  if (made.length === 0) return null;
  const first = made[0]!;
  return {
    // Notifikasi lama diganti yang baru (tag sama), jadi judul memuat jumlah semua yang menunggu.
    title: pendingTotal <= 1 ? 'Harga menunggu persetujuan' : `${pendingTotal} harga menunggu persetujuan`,
    body:
      made.length === 1
        ? `${requestedBy} mengubah ${first.name}: ${first.summary}`
        : `${requestedBy} mengubah harga ${made.length} barang, antara lain ${first.name}.`,
    url: '/#persetujuan',
    tag: 'persetujuan-harga',
  };
}
