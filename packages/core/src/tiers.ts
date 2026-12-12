import type { PriceTier, Product, ProductUnit, Rupiah } from './types';

export interface ResolvedPrice {
  unitPrice: Rupiah;
  /** true bila harga yang dipakai bukan tingkat terendah (eceran), yaitu harga grosir. */
  isWholesale: boolean;
  tier: PriceTier;
}

function sortedTiers(unit: ProductUnit): PriceTier[] {
  return [...unit.tiers].sort((a, b) => a.minQty - b.minQty);
}

/**
 * Memilih harga per satuan untuk jumlah tertentu. Tingkat dengan minQty
 * terbesar yang masih <= qty menang. Bila qty di bawah tingkat terendah,
 * tingkat terendah dipakai. Mengembalikan null bila satuan belum punya harga.
 */
export function resolveUnitPrice(unit: ProductUnit, qty: number): ResolvedPrice | null {
  const tiers = sortedTiers(unit);
  const lowest = tiers[0];
  if (!lowest) return null;

  let chosen = lowest;
  for (const tier of tiers) {
    if (qty >= tier.minQty) chosen = tier;
  }
  return { unitPrice: chosen.price, isWholesale: chosen !== lowest, tier: chosen };
}

/**
 * Jumlah berikutnya yang membuat harga turun, untuk petunjuk seperti
 * "Beli 12 dapat Rp3.300". null bila sudah di tingkat termurah.
 */
export function nextTier(unit: ProductUnit, qty: number): PriceTier | null {
  return sortedTiers(unit).find((tier) => tier.minQty > qty) ?? null;
}

/** Barang boleh tampil di kasir bila minimal satu satuannya sudah punya harga. */
export function hasAnyPrice(product: Product): boolean {
  return product.units.some((unit) => unit.tiers.length > 0);
}

/** Validasi data harga sebelum disimpan (dipakai admin dan impor). */
export function validateTiers(tiers: readonly PriceTier[]): string[] {
  const errors: string[] = [];
  const seen = new Set<number>();
  for (const tier of tiers) {
    if (!Number.isSafeInteger(tier.minQty) || tier.minQty < 1) {
      errors.push('Jumlah minimal harus bilangan bulat 1 atau lebih.');
    }
    if (!Number.isSafeInteger(tier.price) || tier.price <= 0) {
      errors.push('Harga harus rupiah bulat lebih dari 0.');
    }
    if (seen.has(tier.minQty)) {
      errors.push(`Jumlah minimal ${tier.minQty} dipakai lebih dari sekali.`);
    }
    seen.add(tier.minQty);
  }
  if (tiers.length > 0 && !tiers.some((tier) => tier.minQty === 1)) {
    errors.push('Harus ada harga untuk pembelian 1.');
  }
  return errors;
}

export interface BarcodeMatch {
  product: Product;
  unitIndex: number;
}

/**
 * Indeks barcode -> produk dan satuan. Kode Stok dipetakan ke satuan
 * terkecil, kecuali bila ada satuan yang barcodenya sama persis.
 */
export function buildBarcodeIndex(products: readonly Product[]): Map<string, BarcodeMatch> {
  const index = new Map<string, BarcodeMatch>();
  for (const product of products) {
    if (!product.isActive) continue;
    const code = product.code.trim();
    if (code !== '' && !index.has(code)) index.set(code, { product, unitIndex: 0 });
    product.units.forEach((unit, unitIndex) => {
      const barcode = unit.barcode?.trim();
      if (barcode) index.set(barcode, { product, unitIndex });
    });
  }
  return index;
}
