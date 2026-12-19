import { calculateInvoiceLine, supplierKey, type ProfitRule, type UnitPrices } from '@tm/core';
import { z } from 'zod';
import { applyPrices, currentPrices, replacePending, requestPriceChange } from './approvals';
import type { WebUser } from './auth';
import { withTransaction, type Db } from './db';
import type { MadeRequest } from './products';
import { receiveWith, StockError } from './stock';

/**
 * Kalkulator harga jual (admin dan pemilik): persen untung per barang/pemasok/kategori/umum,
 * pengaturan pembulatan dan PPN, dan simpan satu faktur sekaligus (stok masuk + harga jual baru).
 */

/** Rincian hitungan satu baris faktur yang disimpan di riwayat barang datang. */
export interface InvoiceCalc {
  price: number;
  discounts: number[];
  cut: number;
  ppnMode: 'NO_PPN' | 'PPN_EXCLUDED' | 'PPN_INCLUDED';
  ppnPercent: number;
  total: number;
  costPerBase: number;
}

export interface PricingSetup {
  rounding: number;
  ppnPercent: number;
  /** ref: CATEGORY = nama kategori, SUPPLIER = supplierKey, PRODUCT = id barang, DEFAULT = null. */
  rules: (ProfitRule & { label: string | null })[];
  /** Nama pemasok yang pernah dipakai, untuk pilihan saat mengetik. */
  suppliers: string[];
}

export async function pricingSetup(db: Db): Promise<PricingSetup> {
  const settings = await db.query<{ rounding: number; ppn_percent: string }>(`SELECT rounding, ppn_percent FROM pricing_settings`);
  const rules = await db.query<{ kind: ProfitRule['kind']; ref: string; percent: string; label: string | null }>(
    `SELECT r.kind, CASE r.kind WHEN 'CATEGORY' THEN c.name ELSE r.ref END AS ref, r.percent,
       CASE r.kind WHEN 'CATEGORY' THEN c.name WHEN 'PRODUCT' THEN p.name WHEN 'SUPPLIER' THEN r.label END AS label
     FROM profit_rules r
     LEFT JOIN categories c ON r.kind = 'CATEGORY' AND c.id::text = r.ref
     LEFT JOIN products p ON r.kind = 'PRODUCT' AND p.id::text = r.ref
     WHERE (r.kind <> 'CATEGORY' OR c.id IS NOT NULL) AND (r.kind <> 'PRODUCT' OR p.id IS NOT NULL)
     ORDER BY r.kind, label`,
  );
  const suppliers = await db.query<{ name: string }>(
    `SELECT DISTINCT ON (lower(name)) name FROM (
       SELECT supplier AS name FROM stock_receipts WHERE supplier IS NOT NULL
       UNION ALL SELECT label FROM profit_rules WHERE kind = 'SUPPLIER' AND label IS NOT NULL
     ) s ORDER BY lower(name), name`,
  );
  const row = settings.rows[0]!;
  return {
    rounding: row.rounding,
    ppnPercent: Number(row.ppn_percent),
    rules: rules.rows.map((r) => ({ kind: r.kind, ref: r.kind === 'DEFAULT' ? null : r.ref, percent: Number(r.percent), label: r.label })),
    suppliers: suppliers.rows.map((r) => r.name),
  };
}

const percent = z.number().gt(0).lt(100);

export const ruleBody = z.object({
  kind: z.enum(['DEFAULT', 'CATEGORY', 'SUPPLIER', 'PRODUCT']),
  /** CATEGORY: nama kategori. SUPPLIER: nama pemasok. PRODUCT: id barang. DEFAULT: kosong. */
  ref: z.string().trim().max(100).default(''),
  /** null = hapus aturan ini. */
  percent: percent.nullable(),
});

/** Menyimpan atau menghapus satu aturan persen untung. */
export async function saveRule(db: Db, body: z.infer<typeof ruleBody>, userId: string): Promise<void> {
  let ref = '';
  let label: string | null = null;
  if (body.kind === 'CATEGORY') {
    const found = await db.query<{ id: string }>(`SELECT id FROM categories WHERE name = $1`, [body.ref]);
    if (!found.rows[0]) throw new StockError('Kategori tidak ditemukan.');
    ref = found.rows[0].id;
  } else if (body.kind === 'SUPPLIER') {
    ref = supplierKey(body.ref);
    label = body.ref.replace(/\s+/g, ' ');
    if (!ref) throw new StockError('Isi nama pemasok.');
  } else if (body.kind === 'PRODUCT') {
    if (!z.uuid().safeParse(body.ref).success) throw new StockError('Barang tidak ditemukan.');
    ref = body.ref;
  }
  if (body.percent === null) {
    await db.query(`DELETE FROM profit_rules WHERE kind = $1 AND ref = $2`, [body.kind, ref]);
    return;
  }
  await db.query(
    `INSERT INTO profit_rules (kind, ref, label, percent, updated_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (kind, ref) DO UPDATE SET label = EXCLUDED.label, percent = EXCLUDED.percent,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [body.kind, ref, label, body.percent, userId],
  );
}

export const settingsBody = z.object({
  rounding: z.union([z.literal(100), z.literal(500), z.literal(1000)]),
  ppnPercent: z.number().min(0).lt(100),
});

export async function saveSettings(db: Db, body: z.infer<typeof settingsBody>): Promise<void> {
  await db.query(`UPDATE pricing_settings SET rounding = $1, ppn_percent = $2`, [body.rounding, body.ppnPercent]);
}

const rupiah = z.number().int().min(0).max(1_000_000_000);

export const invoiceBody = z.object({
  supplier: z.string().trim().max(100).optional(),
  note: z.string().trim().max(300).optional(),
  /** true = stok bertambah dan modal diperbarui (Barang datang). false = hanya harga jual. */
  addStock: z.boolean(),
  ppnMode: z.enum(['NO_PPN', 'PPN_EXCLUDED', 'PPN_INCLUDED']),
  ppnPercent: z.number().min(0).lt(100),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        /** Satuan beli di faktur, misalnya karton. */
        unitId: z.uuid(),
        qty: z.number().int().min(1).max(1_000_000),
        /** Harga di faktur per satuan beli. Kosong (misalnya barang bonus) = modal tidak berubah. */
        price: rupiah.min(1).optional(),
        discounts: z.array(z.number().min(0).lt(100)).max(5),
        cut: rupiah,
        /** Harga jual eceran baru per satuan. Satuan yang tidak disebut tidak diubah. */
        prices: z.array(z.object({ unitId: z.uuid(), price: rupiah.min(1) })).max(10),
      }),
    )
    .min(1)
    .max(200),
});

export interface InvoiceOutcome {
  /** Id barang datang, bila stok ditambah. */
  receiptId: string | null;
  items: number;
  pricesChanged: number;
}

/**
 * Menyimpan satu faktur: modal dihitung ulang di server dengan rumus yang sama, stok bertambah
 * (bila addStock), dan harga jual eceran baru langsung berlaku. Untuk admin, perubahan harga
 * dicatat supaya pemilik dikabari dan bisa mengembalikan harga lama.
 */
export async function saveInvoice(
  db: Db,
  body: z.infer<typeof invoiceBody>,
  actor: WebUser,
  made: MadeRequest[] = [],
): Promise<InvoiceOutcome> {
  return withTransaction(db, async (client) => {
    const receiveItems = [];
    let pricesChanged = 0;
    for (const item of body.items) {
      const owned = await client.query<{ name: string; contents: number }>(
        `SELECT p.name, u.contents FROM products p JOIN product_units u ON u.product_id = p.id AND u.id = $2 WHERE p.id = $1`,
        [item.productId, item.unitId],
      );
      const product = owned.rows[0];
      if (!product) throw new StockError('Ada barang atau satuan yang tidak ditemukan. Muat ulang halaman.');
      let calc: InvoiceCalc | undefined;
      let unitCost: number | undefined;
      if (item.price !== undefined) {
        let line;
        try {
          line = calculateInvoiceLine({
            price: item.price,
            qty: item.qty,
            contents: product.contents,
            discounts: item.discounts,
            cut: item.cut,
            ppnMode: body.ppnMode,
            ppnRatePercent: body.ppnPercent,
          });
        } catch (error) {
          throw new StockError(`${product.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
        unitCost = line.costPerUnit;
        calc = {
          price: item.price,
          discounts: item.discounts,
          cut: item.cut,
          ppnMode: body.ppnMode,
          ppnPercent: body.ppnPercent,
          total: line.total,
          costPerBase: line.costPerBase,
        };
      }
      receiveItems.push({ productId: item.productId, unitId: item.unitId, qty: item.qty, ...(unitCost === undefined ? {} : { unitCost, calc }) });

      if (item.prices.length === 0) continue;
      const current = await currentPrices(client, item.productId);
      const next: UnitPrices[] = [];
      for (const wanted of item.prices) {
        const unit = current.find((u) => u.unitId === wanted.unitId);
        if (!unit) throw new StockError(`${product.name}: satuan tidak ditemukan. Muat ulang halaman.`);
        next.push({ ...unit, tiers: [...unit.tiers.filter((t) => t.minQty !== 1), { minQty: 1, price: wanted.price }] });
      }
      if (actor.role === 'ADMIN') {
        const request = await requestPriceChange(client, item.productId, actor.id, next);
        if (request) made.push({ name: product.name, summary: request.summary });
      } else {
        await replacePending(client, item.productId);
        await applyPrices(client, item.productId, next);
      }
      const changed = next.filter((unit) => {
        const before = current.find((u) => u.unitId === unit.unitId)?.tiers.find((t) => t.minQty === 1)?.price;
        return before !== unit.tiers.find((t) => t.minQty === 1)?.price;
      });
      if (changed.length > 0) {
        pricesChanged += changed.length;
        await client.query(
          `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
           VALUES ($1, 'INVOICE_PRICE', 'product', $2, $3, $4)`,
          [actor.id, item.productId, JSON.stringify(current), JSON.stringify({ next: changed, calc: calc ?? null })],
        );
      }
    }
    const receipt = body.addStock
      ? await receiveWith(client, { supplier: body.supplier, note: body.note, items: receiveItems }, actor.id)
      : null;
    return { receiptId: receipt?.id ?? null, items: body.items.length, pricesChanged };
  });
}
