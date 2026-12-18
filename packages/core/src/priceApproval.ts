import { formatRupiah } from './money';
import type { PriceTier } from './types';

/** Harga satu satuan dalam ajuan perubahan harga (admin) yang menunggu persetujuan pemilik. */
export interface UnitPrices {
  unitId: string;
  unit: string;
  contents: number;
  tiers: PriceTier[];
}

function sortedTiers(tiers: PriceTier[]): PriceTier[] {
  return [...tiers].sort((a, b) => a.minQty - b.minQty);
}

export function sameTiers(a: PriceTier[], b: PriceTier[]): boolean {
  const x = sortedTiers(a);
  const y = sortedTiers(b);
  return x.length === y.length && x.every((tier, i) => tier.minQty === y[i]!.minQty && tier.price === y[i]!.price);
}

/**
 * Satuan yang harganya berbeda dari harga sekarang. Hanya ini yang perlu disetujui pemilik.
 * Satuan yang tidak ada di `next` dianggap tidak diubah.
 */
export function changedUnits(current: UnitPrices[], next: UnitPrices[]): UnitPrices[] {
  return next
    .filter((unit) => !sameTiers(current.find((c) => c.unitId === unit.unitId)?.tiers ?? [], unit.tiers))
    .map((unit) => ({ ...unit, tiers: sortedTiers(unit.tiers) }));
}

/** Harga eceran (tingkat paling kecil) sebuah satuan, atau null bila belum ada harga. */
export function retailPrice(tiers: PriceTier[]): number | null {
  return sortedTiers(tiers)[0]?.price ?? null;
}

/**
 * Ringkasan pendek untuk notifikasi HP dan daftar, misalnya
 * "PCS Rp3.500 → Rp3.700" atau "DUS belum ada harga → Rp150.000".
 */
export function describePriceChange(current: UnitPrices[], next: UnitPrices[]): string {
  return next
    .map((unit) => {
      const before = retailPrice(current.find((c) => c.unitId === unit.unitId)?.tiers ?? []);
      const after = retailPrice(unit.tiers);
      const from = before === null ? 'belum ada harga' : formatRupiah(before);
      const to = after === null ? 'tanpa harga' : formatRupiah(after);
      const wholesale = unit.tiers.length > 1 ? ` (+${unit.tiers.length - 1} harga grosir)` : '';
      return `${unit.unit} ${from} → ${to}${wholesale}`;
    })
    .join(', ');
}
