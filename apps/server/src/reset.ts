import type pg from 'pg';
import { withTransaction, type Db } from './db';

/** Tanda penghapusan data percobaan terakhir; null bila belum pernah. */
export interface DataReset {
  id: string;
  at: string;
}

export async function currentReset(db: Db): Promise<DataReset | null> {
  const { rows } = await db.query<{ reset_id: string; reset_at: Date }>('SELECT reset_id, reset_at FROM data_reset');
  const row = rows[0];
  return row ? { id: row.reset_id, at: row.reset_at.toISOString() } : null;
}

/** Banyak data yang akan (atau sudah) dihapus, untuk ditampilkan sebelum yakin. */
export interface TrialCounts {
  sales: number;
  shifts: number;
  cashMovements: number;
  stockReceipts: number;
  stockMovements: number;
  priceChanges: number;
  auditLog: number;
  productsWithStock: number;
  costsRestored: number;
}

// Modal yang berubah karena barang datang percobaan, dan sejak itu tidak diubah
// tangan: kembalikan ke modal sebelum barang datang pertama.
const COSTS_TO_RESTORE = `
  WITH changes AS (
    SELECT entity_id::uuid AS product_id, before, after,
           row_number() OVER (PARTITION BY entity_id ORDER BY id) AS first_rank,
           row_number() OVER (PARTITION BY entity_id ORDER BY id DESC) AS last_rank
    FROM audit_log WHERE action = 'RECEIVE_COST' AND entity = 'product'
  ),
  first_change AS (SELECT product_id, (before->>'cost')::bigint AS cost FROM changes WHERE first_rank = 1),
  last_change AS (SELECT product_id, (after->>'cost')::bigint AS cost FROM changes WHERE last_rank = 1)
  SELECT p.id, f.cost
  FROM products p
  JOIN first_change f ON f.product_id = p.id
  JOIN last_change l ON l.product_id = p.id
  WHERE p.avg_cost = l.cost AND p.avg_cost <> f.cost`;

export async function countTrialData(db: Db | pg.PoolClient): Promise<TrialCounts> {
  const { rows } = await db.query<Record<keyof TrialCounts, string>>(`
    SELECT (SELECT count(*) FROM sales) AS "sales",
           (SELECT count(*) FROM shifts) AS "shifts",
           (SELECT count(*) FROM cash_movements) AS "cashMovements",
           (SELECT count(*) FROM stock_receipts) AS "stockReceipts",
           (SELECT count(*) FROM stock_movements) AS "stockMovements",
           (SELECT count(*) FROM price_change_requests) AS "priceChanges",
           (SELECT count(*) FROM audit_log) AS "auditLog",
           (SELECT count(*) FROM products WHERE stock <> 0 OR counted_at IS NOT NULL) AS "productsWithStock",
           (SELECT count(*) FROM (${COSTS_TO_RESTORE}) c) AS "costsRestored"`);
  const row = rows[0]!;
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)])) as unknown as TrialCounts;
}

/**
 * Menghapus data percobaan sebelum toko mulai memakai aplikasi:
 * penjualan, shift, kas masuk/keluar, barang datang, riwayat stok, riwayat
 * perubahan harga, dan log audit. Stok semua barang jadi 0 dan "belum
 * dihitung", supaya diisi lewat hitung stok pertama.
 *
 * Yang TIDAK dihapus: barang, satuan, harga, kategori, persen untung,
 * pengaturan toko, akun (pemilik, admin, kasir), PC kasir yang tersambung,
 * dan notifikasi HP.
 *
 * Setelahnya tanda data_reset diperbarui; PC kasir membacanya lalu ikut
 * menghapus salinan lokalnya.
 */
export async function resetTrialData(db: Db): Promise<{ counts: TrialCounts; reset: DataReset }> {
  return withTransaction(db, async (client) => {
    // Kunci tabel penjualan supaya tidak ada kiriman kasir yang masuk di tengah jalan.
    await client.query('LOCK TABLE sales, shifts, cash_movements IN EXCLUSIVE MODE');
    const counts = await countTrialData(client);
    await client.query(`UPDATE products p SET avg_cost = c.cost, updated_at = now() FROM (${COSTS_TO_RESTORE}) c WHERE p.id = c.id`);
    // TRUNCATE tidak memicu pemicu "log audit tidak boleh dihapus" (pemicu per baris),
    // jadi log audit hanya bisa dikosongkan lewat perintah ini di VPS.
    await client.query(`TRUNCATE sale_payments, sale_items, sales, cash_movements, shifts,
      stock_receipt_items, stock_receipts, stock_movements, price_change_requests, audit_log,
      kasir_pairing_codes RESTART IDENTITY`);
    await client.query('UPDATE products SET stock = 0, counted_at = NULL WHERE stock <> 0 OR counted_at IS NOT NULL');
    // Stok berubah: minta PC kasir mengambil ulang daftar barang.
    await client.query('UPDATE catalog_version SET version = version + 1');
    const { rows } = await client.query<{ reset_id: string; reset_at: Date }>(
      `INSERT INTO data_reset (reset_id, reset_at) VALUES (gen_random_uuid(), now())
       ON CONFLICT (id) DO UPDATE SET reset_id = excluded.reset_id, reset_at = excluded.reset_at
       RETURNING reset_id, reset_at`,
    );
    return { counts, reset: { id: rows[0]!.reset_id, at: rows[0]!.reset_at.toISOString() } };
  });
}
