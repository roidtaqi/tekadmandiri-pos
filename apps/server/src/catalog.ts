import type { Product } from '@tm/core';
import type { Db } from './db';

interface CatalogRow {
  id: string;
  code: string;
  name: string;
  category: string | null;
  stock: number;
  is_active: boolean;
  units: { name: string; contents: number; barcode: string | null; tiers: { minQty: number; price: number }[] }[];
}

/**
 * Katalog untuk aplikasi kasir, dalam bentuk `Product` dari @tm/core.
 * Hanya harga yang sudah berlaku; ajuan harga yang belum disetujui tidak ikut.
 * Barang tanpa harga tetap dikirim: kasir menampilkannya, tapi menolak memasukkannya ke keranjang.
 * Modal dan laba tidak pernah dikirim ke kasir.
 */
export async function loadCatalog(db: Db): Promise<Product[]> {
  const { rows } = await db.query<CatalogRow>(`
    SELECT p.id, p.code, p.name, c.name AS category, p.stock, p.is_active,
      COALESCE((
        SELECT json_agg(json_build_object(
          'name', u.name,
          'contents', u.contents,
          'barcode', u.barcode,
          'tiers', COALESCE((
            SELECT json_agg(json_build_object('minQty', t.min_qty, 'price', t.price) ORDER BY t.min_qty)
            FROM price_tiers t WHERE t.unit_id = u.id
          ), '[]'::json)
        ) ORDER BY u.contents, u.sort)
        FROM product_units u WHERE u.product_id = p.id
      ), '[]'::json) AS units
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.is_active
    ORDER BY p.name
  `);

  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    ...(row.category ? { category: row.category } : {}),
    stock: row.stock,
    isActive: row.is_active,
    units: row.units.map((unit) => ({
      name: unit.name,
      contents: unit.contents,
      ...(unit.barcode ? { barcode: unit.barcode } : {}),
      tiers: unit.tiers.map((tier) => ({ minQty: tier.minQty, price: Number(tier.price) })),
    })),
  }));
}

/** Nomor versi daftar barang (lihat migrasi 008). Murah, dipanggil kasir tiap beberapa detik. */
export async function catalogVersion(db: Db): Promise<number> {
  const { rows } = await db.query<{ version: string }>('SELECT version FROM catalog_version');
  return Number(rows[0]?.version ?? 0);
}
