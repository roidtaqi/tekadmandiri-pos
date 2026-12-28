import { parseAmount } from './productImport';

/**
 * Ubah Harga Cepat di web: satu alur scan → ketik harga → Enter → scan lagi.
 * Kolom harga bisa saja menerima scan barang berikutnya, jadi isinya diperiksa dulu
 * supaya barcode tidak pernah tersimpan sebagai harga.
 */
export type PriceEntry =
  | { kind: 'harga'; price: number }
  /** Isinya barcode atau kode barang: pindah ke barang itu, harga tidak disimpan. */
  | { kind: 'scan'; code: string }
  | { kind: 'salah'; text: string };

/** Harga eceran di toko ini tidak pernah sampai 10 juta; angka 8 digit ke atas dianggap barcode. */
export const MAX_QUICK_PRICE = 9_999_999;

export function readPriceEntry(typed: string): PriceEntry {
  const text = typed.trim();
  if (/^\d{8,14}$/.test(text)) return { kind: 'scan', code: text };
  if (/^\d{15,}$/.test(text)) {
    return { kind: 'salah', text: 'Barcode ikut masuk ke kolom harga. Harga belum disimpan, ketik ulang harganya.' };
  }
  const price = parseAmount(text);
  if (price === null) {
    return text ? { kind: 'scan', code: text } : { kind: 'salah', text: 'Ketik harga jual dulu.' };
  }
  if (price <= 0) return { kind: 'salah', text: 'Harga harus lebih dari Rp0.' };
  if (price > MAX_QUICK_PRICE) {
    return { kind: 'salah', text: 'Harga terlalu besar. Periksa lagi angkanya.' };
  }
  return { kind: 'harga', price };
}

/** Peringatan sebelum menyimpan harga yang janggal; null = tidak ada yang janggal. */
export function priceWarning(next: number, before: { price: number | null; cost: number }): string | null {
  if (before.cost > 0 && next < before.cost) return 'Harga jual lebih kecil dari modal yang tercatat.';
  if (before.price && (next > before.price * 2 || next * 2 < before.price)) return 'Harga berubah jauh dari harga lama.';
  return null;
}
