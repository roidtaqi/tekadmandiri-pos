import { normalizeProductDraft, validateProductDraft, type ProductDraft } from '@tm/core';
import type pg from 'pg';
import { z } from 'zod';
import { withTransaction, type Db } from './db';

const rupiah = z.number().int().min(0).max(1_000_000_000);

export const importBody = z.object({
  items: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(200),
        unit: z.string().trim().min(1).max(20),
        category: z.string().trim().max(100).optional(),
        barcode: z.string().trim().max(64).optional(),
        cost: rupiah.optional(),
        price: rupiah.min(1).optional(),
        stock: z.number().int().min(-1_000_000).max(100_000_000).optional(),
      }),
    )
    .min(1)
    .max(20_000),
});
export type ImportBody = z.infer<typeof importBody>;

export interface ImportOutcome {
  created: number;
  updated: number;
  pricesSet: number;
  /** Barcode yang tidak dipakai karena sudah milik barang lain. */
  barcodeTaken: string[];
}

async function categoryIds(client: pg.PoolClient, names: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(names)];
  if (unique.length > 0) {
    await client.query(`INSERT INTO categories (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING`, [unique]);
  }
  const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM categories`);
  return new Map(rows.map((row) => [row.name, row.id]));
}

/**
 * Menyimpan barang hasil impor. Kode Stock jadi kunci: kode yang sudah ada diperbarui, yang baru ditambahkan.
 * - Nama, satuan terkecil, kategori, dan modal diperbarui bila ada di file.
 * - Harga jual eceran langsung berlaku karena yang mengimpor adalah pemilik.
 * - Stok awal hanya diisi untuk barang baru, supaya stok yang sudah berjalan tidak tertimpa.
 * - Barang yang tidak ada di file dibiarkan.
 */
export async function importProducts(db: Db, body: ImportBody, userId: string): Promise<ImportOutcome> {
  return withTransaction(db, async (client) => {
    const categories = await categoryIds(
      client,
      body.items.flatMap((item) => (item.category ? [item.category] : [])),
    );
    const outcome: ImportOutcome = { created: 0, updated: 0, pricesSet: 0, barcodeTaken: [] };
    // Kode dicocokkan tanpa membedakan huruf besar/kecil (mis. "a20052752a" lama = "A20052752A" baru),
    // supaya tidak muncul barang kembar. Kode lama yang dipakai.
    const existing = await client.query<{ code: string }>(`SELECT code FROM products`);
    const codes = new Map(existing.rows.map((row) => [row.code.toLowerCase(), row.code]));

    for (const item of body.items) {
      const code = codes.get(item.code.toLowerCase()) ?? item.code;
      codes.set(code.toLowerCase(), code);
      const product = await client.query<{ id: string; inserted: boolean }>(
        `INSERT INTO products (code, name, category_id, avg_cost, stock)
         VALUES ($1, $2, $3, COALESCE($4, 0), COALESCE($5, 0))
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           category_id = COALESCE($3, products.category_id),
           avg_cost = COALESCE($4, products.avg_cost),
           is_active = TRUE,
           updated_at = now()
         RETURNING id, (xmax = 0) AS inserted`,
        [code, item.name, item.category ? categories.get(item.category) : null, item.cost ?? null, item.stock ?? null],
      );
      const { id, inserted } = product.rows[0]!;
      if (inserted) outcome.created += 1;
      else outcome.updated += 1;
      if (inserted && item.stock) {
        await client.query(
          `INSERT INTO stock_movements (product_id, qty_change, reason, note, user_id)
           VALUES ($1, $2, 'IMPORT', 'Stok awal dari impor', $3)`,
          [id, item.stock, userId],
        );
      }

      // Barcode hanya dipakai bila belum dimiliki barang lain.
      let barcode = item.barcode ?? null;
      if (barcode) {
        const owner = await client.query<{ product_id: string }>(
          `SELECT product_id FROM product_units WHERE barcode = $1`,
          [barcode],
        );
        if (owner.rows[0] && owner.rows[0].product_id !== id) {
          outcome.barcodeTaken.push(`${code} (${barcode})`);
          barcode = null;
        }
      }

      // Satuan terkecil (isi 1) selalu ada satu per barang.
      const smallest = await client.query<{ id: string }>(
        `SELECT id FROM product_units WHERE product_id = $1 AND contents = 1 ORDER BY sort LIMIT 1`,
        [id],
      );
      let unitId = smallest.rows[0]?.id;
      if (unitId) {
        await client.query(
          `UPDATE product_units SET name = $2, barcode = COALESCE($3, barcode) WHERE id = $1`,
          [unitId, item.unit, barcode],
        );
      } else {
        const created = await client.query<{ id: string }>(
          `INSERT INTO product_units (product_id, name, contents, barcode) VALUES ($1, $2, 1, $3) RETURNING id`,
          [id, item.unit, barcode],
        );
        unitId = created.rows[0]!.id;
      }

      if (item.price) {
        await client.query(
          `INSERT INTO price_tiers (unit_id, min_qty, price) VALUES ($1, 1, $2)
           ON CONFLICT (unit_id, min_qty) DO UPDATE SET price = EXCLUDED.price`,
          [unitId, item.price],
        );
        outcome.pricesSet += 1;
      }
    }
    await client.query(
      `INSERT INTO audit_log (user_id, action, entity, after) VALUES ($1, 'IMPORT_PRODUCTS', 'product', $2)`,
      [userId, { items: body.items.length, ...outcome }],
    );
    return outcome;
  });
}

export interface ProductRow {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit: string | null;
  price: number | null;
  cost: number;
  stock: number;
}

export const listQuery = z.object({
  q: z.string().trim().max(100).default(''),
  saring: z.enum(['semua', 'tanpa-harga', 'disembunyikan']).default('semua'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

const PAGE_SIZE = 50;

/** Semua barang aktif untuk diunduh sebagai Excel, diisi harganya, lalu diimpor lagi. */
export async function exportProducts(db: Db): Promise<ProductRow[]> {
  const { rows } = await db.query<ProductRow>(
    `SELECT p.id, p.code, p.name, c.name AS category, u.name AS unit, t.price, p.avg_cost AS cost, p.stock
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN LATERAL (
       SELECT id, name FROM product_units WHERE product_id = p.id AND contents = 1 ORDER BY sort LIMIT 1
     ) u ON TRUE
     LEFT JOIN price_tiers t ON t.unit_id = u.id AND t.min_qty = 1
     WHERE p.is_active
     ORDER BY c.name NULLS LAST, p.name`,
  );
  return rows;
}

/** Daftar barang untuk web: cari nama, kode, atau barcode. */
export async function listProducts(db: Db, query: z.infer<typeof listQuery>) {
  const where = [query.saring === 'disembunyikan' ? 'NOT p.is_active' : 'p.is_active'];
  const params: unknown[] = [];
  if (query.q) {
    params.push(`%${query.q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
    where.push(`(p.name ILIKE $${params.length} OR p.code ILIKE $${params.length} OR u.barcode ILIKE $${params.length})`);
  }
  if (query.saring === 'tanpa-harga') where.push('t.price IS NULL');
  const from = `
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN LATERAL (
      SELECT id, name, barcode FROM product_units WHERE product_id = p.id AND contents = 1 ORDER BY sort LIMIT 1
    ) u ON TRUE
    LEFT JOIN price_tiers t ON t.unit_id = u.id AND t.min_qty = 1
    WHERE ${where.join(' AND ')}`;
  const [rows, totals] = await Promise.all([
    db.query<ProductRow>(
      `SELECT p.id, p.code, p.name, c.name AS category, u.name AS unit, t.price, p.avg_cost AS cost, p.stock
       ${from} ORDER BY p.name LIMIT ${PAGE_SIZE} OFFSET ${(query.page - 1) * PAGE_SIZE}`,
      params,
    ),
    db.query<{ total: number; no_price: number; hidden: number }>(
      `SELECT count(*)::int AS total,
         (SELECT count(*)::int FROM products WHERE NOT is_active) AS hidden,
         (SELECT count(*)::int FROM products p2
            LEFT JOIN LATERAL (SELECT id FROM product_units WHERE product_id = p2.id AND contents = 1 LIMIT 1) u2 ON TRUE
            LEFT JOIN price_tiers t2 ON t2.unit_id = u2.id AND t2.min_qty = 1
          WHERE p2.is_active AND t2.price IS NULL) AS no_price
       ${from}`,
      params,
    ),
  ]);
  const counts = totals.rows[0]!;
  return { products: rows.rows, total: counts.total, noPrice: counts.no_price, hidden: counts.hidden, pageSize: PAGE_SIZE };
}

export const priceBody = z.object({
  price: rupiah.min(1),
  cost: rupiah.optional(),
});

/**
 * Pemilik mengisi atau mengubah harga jual eceran (dan modal) satuan terkecil. Langsung berlaku
 * karena pemilik sendiri yang menyetujui harga; perubahan dicatat di log audit.
 */
export async function setPrice(
  db: Db,
  productId: string,
  body: z.infer<typeof priceBody>,
  userId: string,
): Promise<ProductRow | null> {
  return withTransaction(db, async (client) => {
    const current = await client.query<{ unit_id: string; price: number | null; cost: number }>(
      `SELECT u.id AS unit_id, t.price, p.avg_cost AS cost
       FROM products p
       JOIN product_units u ON u.product_id = p.id AND u.contents = 1
       LEFT JOIN price_tiers t ON t.unit_id = u.id AND t.min_qty = 1
       WHERE p.id = $1
       ORDER BY u.sort LIMIT 1
       FOR UPDATE OF p`,
      [productId],
    );
    const before = current.rows[0];
    if (!before) return null;
    await client.query(
      `INSERT INTO price_tiers (unit_id, min_qty, price) VALUES ($1, 1, $2)
       ON CONFLICT (unit_id, min_qty) DO UPDATE SET price = EXCLUDED.price`,
      [before.unit_id, body.price],
    );
    await client.query(
      `UPDATE products SET avg_cost = COALESCE($2, avg_cost), updated_at = now() WHERE id = $1`,
      [productId, body.cost ?? null],
    );
    await client.query(
      `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
       VALUES ($1, 'SET_PRICE', 'product', $2, $3, $4)`,
      [
        userId,
        productId,
        { price: before.price, cost: before.cost },
        { price: body.price, cost: body.cost ?? before.cost },
      ],
    );
    const { rows } = await client.query<ProductRow>(
      `SELECT p.id, p.code, p.name, c.name AS category, u.name AS unit, t.price, p.avg_cost AS cost, p.stock
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       JOIN product_units u ON u.id = $2
       LEFT JOIN price_tiers t ON t.unit_id = u.id AND t.min_qty = 1
       WHERE p.id = $1`,
      [productId, before.unit_id],
    );
    return rows[0] ?? null;
  });
}

// ---- Ubah dan tambah barang satu per satu ----

const tierSchema = z.object({ minQty: z.number().int().min(1).max(1_000_000), price: rupiah.min(1) });
export const draftSchema = z.object({
  code: z.string().max(64),
  name: z.string().max(200),
  category: z.string().max(100).nullable(),
  cost: rupiah,
  isActive: z.boolean(),
  units: z
    .array(
      z.object({
        id: z.uuid().optional(),
        name: z.string().max(20),
        contents: z.number().int().min(1).max(1_000_000),
        barcode: z.string().max(64).optional(),
        tiers: z.array(tierSchema).max(20),
      }),
    )
    .min(1)
    .max(10),
});

/** Kesalahan yang pesannya boleh langsung ditampilkan ke pemilik. */
export class ProductError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface ProductDetail extends ProductDraft {
  id: string;
  stock: number;
  minStock: number;
}

export async function getProduct(db: Db | pg.PoolClient, id: string): Promise<ProductDetail | null> {
  const { rows } = await db.query<ProductDetail>(
    `SELECT p.id, p.code, p.name, c.name AS category, p.avg_cost AS cost, p.is_active AS "isActive", p.stock, p.min_stock AS "minStock",
       COALESCE((
         SELECT json_agg(json_build_object(
           'id', u.id, 'name', u.name, 'contents', u.contents, 'barcode', u.barcode,
           'tiers', COALESCE((
             SELECT json_agg(json_build_object('minQty', t.min_qty, 'price', t.price) ORDER BY t.min_qty)
             FROM price_tiers t WHERE t.unit_id = u.id
           ), '[]'::json)
         ) ORDER BY u.contents, u.sort)
         FROM product_units u WHERE u.product_id = p.id
       ), '[]'::json) AS units
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1`,
    [id],
  );
  const product = rows[0];
  if (!product) return null;
  product.units = product.units.map((unit) => ({
    ...unit,
    ...(unit.barcode ? { barcode: unit.barcode } : { barcode: undefined }),
    tiers: unit.tiers.map((tier) => ({ minQty: tier.minQty, price: Number(tier.price) })),
  }));
  for (const unit of product.units) if (unit.barcode === undefined) delete unit.barcode;
  return product;
}

export async function listCategories(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `SELECT c.name FROM categories c WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id) ORDER BY c.name`,
  );
  return rows.map((row) => row.name);
}

const isUniqueViolation = (error: unknown): error is { constraint?: string } =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

/**
 * Menyimpan barang dari formulir web. Tanpa `id` = barang baru. Harga dari pemilik langsung berlaku.
 * Satuan yang dihapus dari formulir ikut dihapus beserta harganya; stok tidak diubah di sini.
 */
export async function saveProduct(
  db: Db,
  input: ProductDraft,
  userId: string,
  id?: string,
): Promise<ProductDetail> {
  const errors = validateProductDraft(input);
  if (errors.length > 0) throw new ProductError(errors.join(' '), 400);
  const draft = normalizeProductDraft(input);

  try {
    return await withTransaction(db, async (client) => {
      const before = id ? await getProduct(client, id) : null;
      if (id && !before) throw new ProductError('Barang tidak ditemukan.', 404);

      let categoryId: string | null = null;
      if (draft.category) {
        const category = await client.query<{ id: string }>(
          `INSERT INTO categories (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [draft.category],
        );
        categoryId = category.rows[0]!.id;
      }

      let productId = id;
      if (productId) {
        await client.query(
          `UPDATE products SET code = $2, name = $3, category_id = $4, avg_cost = $5, is_active = $6, updated_at = now()
           WHERE id = $1`,
          [productId, draft.code, draft.name, categoryId, draft.cost, draft.isActive],
        );
      } else {
        const created = await client.query<{ id: string }>(
          `INSERT INTO products (code, name, category_id, avg_cost, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [draft.code, draft.name, categoryId, draft.cost, draft.isActive],
        );
        productId = created.rows[0]!.id;
      }

      // Satuan lama yang tidak ada lagi di formulir dihapus. Sisanya dikosongkan sementara supaya
      // nama dan barcode boleh bertukar antarsatuan tanpa bentrok.
      const keep = draft.units.flatMap((unit) => (unit.id ? [unit.id] : []));
      const owned = before?.units.map((unit) => unit.id!) ?? [];
      if (keep.some((unitId) => !owned.includes(unitId))) throw new ProductError('Satuan tidak dikenal.', 400);
      await client.query(`DELETE FROM product_units WHERE product_id = $1 AND NOT (id = ANY($2::uuid[]))`, [
        productId,
        keep,
      ]);
      await client.query(`UPDATE product_units SET barcode = NULL, name = id::text WHERE product_id = $1`, [productId]);

      for (const [sort, unit] of draft.units.entries()) {
        let unitId = unit.id;
        if (unitId) {
          await client.query(`UPDATE product_units SET name = $2, contents = $3, barcode = $4, sort = $5 WHERE id = $1`, [
            unitId,
            unit.name,
            unit.contents,
            unit.barcode ?? null,
            sort,
          ]);
          await client.query(`DELETE FROM price_tiers WHERE unit_id = $1`, [unitId]);
        } else {
          const created = await client.query<{ id: string }>(
            `INSERT INTO product_units (product_id, name, contents, barcode, sort) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [productId, unit.name, unit.contents, unit.barcode ?? null, sort],
          );
          unitId = created.rows[0]!.id;
        }
        for (const tier of unit.tiers) {
          await client.query(`INSERT INTO price_tiers (unit_id, min_qty, price) VALUES ($1, $2, $3)`, [
            unitId,
            tier.minQty,
            tier.price,
          ]);
        }
      }

      const after = (await getProduct(client, productId))!;
      await client.query(
        `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after)
         VALUES ($1, $2, 'product', $3, $4, $5)`,
        [userId, before ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT', productId, before, after],
      );
      return after;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      if (error.constraint === 'products_code_key') throw new ProductError(`Kode ${draft.code} sudah dipakai barang lain.`, 409);
      if (error.constraint === 'product_units_barcode_key') throw new ProductError('Barcode itu sudah dipakai barang lain.', 409);
    }
    throw error;
  }
}
