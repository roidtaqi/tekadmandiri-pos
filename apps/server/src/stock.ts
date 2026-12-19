import { avgCostAfterReceive, reorderAdvice, SALES_WINDOW_DAYS, type ReorderAdvice, type StockUnit } from '@tm/core';
import type { InvoiceCalc } from './pricing';
import type pg from 'pg';
import { z } from 'zod';
import { withTransaction, type Db } from './db';
import { storeTimeZone } from './reports';

/** Kesalahan stok yang pesannya boleh langsung ditampilkan. */
export class StockError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const qty = z.number().int().min(1).max(1_000_000);

export const receiveBody = z.object({
  supplier: z.string().trim().max(100).optional(),
  note: z.string().trim().max(300).optional(),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        unitId: z.uuid(),
        qty,
        /** Harga beli per satuan ini; kosong = modal tidak berubah. */
        unitCost: z.number().int().min(0).max(1_000_000_000).optional(),
      }),
    )
    .min(1)
    .max(200),
});

export const countBody = z.object({
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        /** Hasil hitung dalam satuan terkecil. */
        counted: z.number().int().min(0).max(100_000_000),
      }),
    )
    .min(1)
    .max(200),
});

export const minStockBody = z.object({ minStock: z.number().int().min(0).max(1_000_000) });

/** Rincian hitungan faktur per barang (harga faktur, diskon, PPN), disimpan untuk riwayat. */
export type ReceiveItem = z.infer<typeof receiveBody>['items'][number] & { calc?: unknown };

/** Barang datang: stok bertambah, modal rata-rata diperbarui bila harga beli diisi. */
export async function receiveStock(db: Db, body: z.infer<typeof receiveBody>, userId: string) {
  return withTransaction(db, (client) => receiveWith(client, body, userId));
}

/** Sama dengan receiveStock, di dalam transaksi yang sudah berjalan (dipakai kalkulator faktur). */
export async function receiveWith(
  client: pg.PoolClient,
  body: { supplier?: string; note?: string; items: ReceiveItem[] },
  userId: string,
) {
  const receipt = await client.query<{ id: string; created_at: string }>(
    `INSERT INTO stock_receipts (supplier, note, user_id) VALUES ($1, $2, $3) RETURNING id, created_at`,
    [body.supplier || null, body.note || null, userId],
  );
  const receiptId = receipt.rows[0]!.id;
  let totalCost = 0;
  for (const item of body.items) {
    const found = await client.query<{ name: string; stock: number; avg_cost: number; unit_name: string; contents: number }>(
      `SELECT p.name, p.stock, p.avg_cost, u.name AS unit_name, u.contents
       FROM products p JOIN product_units u ON u.product_id = p.id AND u.id = $2
       WHERE p.id = $1 FOR UPDATE OF p`,
      [item.productId, item.unitId],
    );
    const product = found.rows[0];
    if (!product) throw new StockError('Ada barang atau satuan yang tidak ditemukan. Muat ulang halaman.');
    const baseQty = item.qty * product.contents;
    const cost = item.unitCost === undefined ? null : item.unitCost * item.qty;
    const avgCost = avgCostAfterReceive(product.stock, product.avg_cost, baseQty, cost);
    totalCost += cost ?? 0;
    await client.query(`UPDATE products SET stock = stock + $2, avg_cost = $3, updated_at = now() WHERE id = $1`, [
      item.productId,
      baseQty,
      avgCost,
    ]);
    await client.query(
      `INSERT INTO stock_receipt_items (receipt_id, product_id, product_name, unit_name, unit_contents, qty, base_qty, unit_cost, calc)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [receiptId, item.productId, product.name, product.unit_name, product.contents, item.qty, baseQty, item.unitCost ?? null,
        item.calc === undefined ? null : JSON.stringify(item.calc)],
    );
    await client.query(
      `INSERT INTO stock_movements (product_id, qty_change, reason, ref_id, note, user_id)
       VALUES ($1, $2, 'RECEIVE', $3, $4, $5)`,
      [item.productId, baseQty, receiptId, body.supplier || null, userId],
    );
    if (avgCost !== product.avg_cost) {
      await client.query(
        `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
         VALUES ($1, 'RECEIVE_COST', 'product', $2, $3, $4)`,
        [userId, item.productId, { cost: product.avg_cost }, { cost: avgCost, receiptId }],
      );
    }
  }
  await client.query(`UPDATE stock_receipts SET total_cost = $2 WHERE id = $1`, [receiptId, totalCost]);
  return { id: receiptId, items: body.items.length, totalCost };
}

export interface ReceiptRow {
  id: string;
  createdAt: string;
  supplier: string | null;
  note: string | null;
  totalCost: number;
  by: string | null;
  items: { name: string; qty: number; unit: string; unitCost: number | null; calc: InvoiceCalc | null }[];
}

/** Riwayat barang datang terbaru. */
export async function recentReceipts(db: Db, limit = 30): Promise<ReceiptRow[]> {
  const { rows } = await db.query<ReceiptRow>(
    `SELECT r.id, to_char(r.created_at AT TIME ZONE $2, 'YYYY-MM-DD"T"HH24:MI') AS "createdAt",
       r.supplier, r.note, r.total_cost AS "totalCost", u.name AS by,
       COALESCE((SELECT json_agg(json_build_object('name', i.product_name, 'qty', i.qty, 'unit', i.unit_name,
                  'unitCost', i.unit_cost, 'calc', i.calc) ORDER BY i.id)
                 FROM stock_receipt_items i WHERE i.receipt_id = r.id), '[]'::json) AS items
     FROM stock_receipts r LEFT JOIN users u ON u.id = r.user_id
     ORDER BY r.created_at DESC LIMIT $1`,
    [limit, storeTimeZone()],
  );
  return rows;
}

export interface CountResult {
  productId: string;
  name: string;
  before: number;
  counted: number;
  difference: number;
  /** Selisih dalam rupiah modal (minus = barang kurang). */
  value: number;
}

/**
 * Hitung stok (opname): stok diganti dengan hasil hitung, selisihnya dicatat.
 * Barang yang sama dua kali di satu kiriman: hitungan terakhir yang dipakai.
 */
export async function countStock(db: Db, body: z.infer<typeof countBody>, userId: string): Promise<CountResult[]> {
  const latest = new Map(body.items.map((item) => [item.productId, item.counted]));
  return withTransaction(db, async (client) => {
    const results: CountResult[] = [];
    for (const [productId, counted] of latest) {
      const found = await client.query<{ name: string; stock: number; avg_cost: number }>(
        `SELECT name, stock, avg_cost FROM products WHERE id = $1 FOR UPDATE`,
        [productId],
      );
      const product = found.rows[0];
      if (!product) throw new StockError('Ada barang yang tidak ditemukan. Muat ulang halaman.');
      const difference = counted - product.stock;
      await client.query(`UPDATE products SET stock = $2, counted_at = now(), updated_at = now() WHERE id = $1`, [
        productId,
        counted,
      ]);
      await client.query(
        `INSERT INTO stock_movements (product_id, qty_change, reason, note, user_id)
         VALUES ($1, $2, 'OPNAME', $3, $4)`,
        [productId, difference, `Stok sistem ${product.stock}, dihitung ${counted}`, userId],
      );
      results.push({
        productId,
        name: product.name,
        before: product.stock,
        counted,
        difference,
        value: difference * product.avg_cost,
      });
    }
    return results;
  });
}

export interface CountRow {
  at: string;
  name: string;
  difference: number;
  note: string | null;
  by: string | null;
}

/** Riwayat hitung stok terbaru, yang ada selisihnya di atas. */
export async function recentCounts(db: Db, limit = 50): Promise<CountRow[]> {
  const { rows } = await db.query<CountRow>(
    `SELECT to_char(m.created_at AT TIME ZONE $2, 'YYYY-MM-DD"T"HH24:MI') AS at,
       p.name, m.qty_change AS difference, m.note, u.name AS by
     FROM stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.user_id
     WHERE m.reason = 'OPNAME'
     ORDER BY m.created_at DESC, m.id DESC LIMIT $1`,
    [limit, storeTimeZone()],
  );
  return rows;
}

export interface ReorderRow extends ReorderAdvice {
  id: string;
  code: string;
  name: string;
  category: string | null;
  stock: number;
  minStock: number;
  sold: number;
  countedAt: string | null;
  units: StockUnit[];
}

/**
 * Barang yang perlu dibeli: dihitung dari penjualan 30 hari terakhir dan batas minimum manual.
 * Urutan: stok habis dulu, lalu yang paling cepat habis.
 */
export async function reorderList(db: Db): Promise<ReorderRow[]> {
  const { rows } = await db.query<Omit<ReorderRow, keyof ReorderAdvice>>(
    `WITH sold AS (
       SELECT i.product_id, sum(i.base_qty)::bigint AS sold
       FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE s.status = 'PAID' AND s.created_at >= now() - make_interval(days => $1) AND i.product_id IS NOT NULL
       GROUP BY i.product_id
     )
     SELECT p.id, p.code, p.name, c.name AS category, p.stock, p.min_stock AS "minStock",
       COALESCE(sold.sold, 0) AS sold, p.counted_at AS "countedAt",
       COALESCE((SELECT json_agg(json_build_object('name', u.name, 'contents', u.contents) ORDER BY u.contents)
                 FROM product_units u WHERE u.product_id = p.id), '[]'::json) AS units
     FROM products p
     LEFT JOIN sold ON sold.product_id = p.id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.is_active AND (sold.sold > 0 OR p.min_stock > 0)`,
    [SALES_WINDOW_DAYS],
  );
  const order = { habis: 0, 'di-bawah-batas': 1, 'cepat-habis': 2 } as const;
  return rows
    .map((row) => ({ ...row, ...reorderAdvice(row) }))
    .filter((row) => row.needed)
    .sort(
      (a, b) =>
        order[a.reason!] - order[b.reason!] ||
        (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) ||
        b.perDay - a.perDay ||
        a.name.localeCompare(b.name),
    );
}

/** Batas minimum manual untuk satu barang (0 = hanya dari kecepatan laku). */
export async function setMinStock(db: Db, productId: string, minStock: number, userId: string): Promise<boolean> {
  return withTransaction(db, async (client) => {
    const before = await client.query<{ min_stock: number }>(
      `SELECT min_stock FROM products WHERE id = $1 FOR UPDATE`,
      [productId],
    );
    if (!before.rows[0]) return false;
    await client.query(`UPDATE products SET min_stock = $2, updated_at = now() WHERE id = $1`, [productId, minStock]);
    await client.query(
      `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
       VALUES ($1, 'SET_MIN_STOCK', 'product', $2, $3, $4)`,
      [userId, productId, { minStock: before.rows[0].min_stock }, { minStock }],
    );
    return true;
  });
}
