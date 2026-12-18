/**
 * Aturan stok: barang datang (stok masuk), hitung stok (opname), dan daftar
 * barang yang perlu dibeli. Semua jumlah dalam satuan terkecil, uang rupiah bulat.
 */

export interface StockUnit {
  name: string;
  /** Isi dalam satuan terkecil, misalnya DUS = 40 PCS. */
  contents: number;
}

/** Hari penjualan yang dipakai untuk menghitung rata-rata laku per hari. */
export const SALES_WINDOW_DAYS = 30;
/** Barang masuk daftar beli bila stoknya cukup untuk kurang dari sekian hari. */
export const REORDER_DAYS = 7;
/** Saran beli: cukup untuk sekian hari penjualan. */
export const TARGET_DAYS = 14;

/**
 * Modal rata-rata setelah barang datang. Harga beli kosong = modal tidak berubah.
 * Bila stok lama nol, minus, atau modalnya belum diisi, modal baru = harga beli ini.
 */
export function avgCostAfterReceive(
  stock: number,
  avgCost: number,
  baseQty: number,
  /** Total harga beli untuk barang yang datang ini (rupiah), null = tidak diisi. */
  totalCost: number | null,
): number {
  if (totalCost === null || baseQty <= 0) return avgCost;
  if (stock <= 0 || avgCost <= 0) return Math.round(totalCost / baseQty);
  return Math.round((stock * avgCost + totalCost) / (stock + baseQty));
}

/** Jumlah hasil hitung dari beberapa satuan, misalnya 2 DUS + 5 PCS = 85 PCS. */
export function countedTotal(entries: { contents: number; qty: number }[]): number {
  return entries.reduce((sum, entry) => sum + entry.contents * entry.qty, 0);
}

/**
 * Menulis jumlah satuan terkecil dengan satuan besar bila ada: 85 -> "2 DUS 5 PCS".
 * Satuan diurutkan dari isi terbesar. Angka minus ditulis dengan tanda minus di depan.
 */
export function formatStock(base: number, units: StockUnit[]): string {
  const sorted = [...units].filter((unit) => unit.contents > 0).sort((a, b) => b.contents - a.contents);
  const smallest = sorted[sorted.length - 1];
  if (!smallest) return base.toLocaleString('id-ID');
  if (base === 0) return `0 ${smallest.name}`;
  let rest = Math.abs(base);
  const parts: string[] = [];
  for (const unit of sorted) {
    const count = Math.floor(rest / unit.contents);
    if (count > 0) {
      parts.push(`${count.toLocaleString('id-ID')} ${unit.name}`);
      rest -= count * unit.contents;
    }
  }
  return `${base < 0 ? '-' : ''}${parts.join(' ')}`;
}

export interface ReorderInput {
  stock: number;
  /** Batas minimum yang diisi manual; 0 = tidak ada. */
  minStock: number;
  /** Jumlah terjual (satuan terkecil) dalam SALES_WINDOW_DAYS hari terakhir. */
  sold: number;
}

export interface ReorderAdvice {
  needed: boolean;
  /** Rata-rata laku per hari (boleh pecahan). */
  perDay: number;
  /** Stok cukup untuk berapa hari lagi; null bila tidak laku sama sekali. */
  daysLeft: number | null;
  /** Saran beli dalam satuan terkecil (0 bila tidak perlu). */
  suggest: number;
  /** Alasan singkat untuk ditampilkan. */
  reason: 'habis' | 'di-bawah-batas' | 'cepat-habis' | null;
}

/**
 * Menentukan apakah barang perlu dibeli. Perlu dibeli bila:
 * - stok sudah habis/minus dan barang laku dalam 30 hari terakhir, atau
 * - stok di bawah atau sama dengan batas minimum manual, atau
 * - stok hanya cukup untuk kurang dari 7 hari penjualan.
 * Saran beli = cukup untuk 14 hari, atau dua kali batas minimum bila lebih besar.
 */
export function reorderAdvice({ stock, minStock, sold }: ReorderInput): ReorderAdvice {
  const perDay = Math.max(0, sold) / SALES_WINDOW_DAYS;
  const daysLeft = perDay > 0 ? Math.max(0, stock) / perDay : null;
  let reason: ReorderAdvice['reason'] = null;
  if (stock <= 0 && (perDay > 0 || minStock > 0)) reason = 'habis';
  else if (minStock > 0 && stock <= minStock) reason = 'di-bawah-batas';
  else if (daysLeft !== null && daysLeft < REORDER_DAYS) reason = 'cepat-habis';
  if (!reason) return { needed: false, perDay, daysLeft, suggest: 0, reason };
  const target = Math.max(Math.ceil(perDay * TARGET_DAYS), minStock * 2, 1);
  return { needed: true, perDay, daysLeft, suggest: Math.max(1, target - Math.max(0, stock)), reason };
}

/**
 * Saran beli dalam satuan terbesar yang isinya tidak melebihi saran, dibulatkan ke atas.
 * Contoh: perlu 30 PCS, DUS isi 24 -> 2 DUS. Perlu 10 PCS, DUS isi 40 -> 10 PCS.
 */
export function suggestInUnit(suggest: number, units: StockUnit[]): { qty: number; unit: StockUnit } | null {
  const sorted = [...units].filter((unit) => unit.contents > 0).sort((a, b) => b.contents - a.contents);
  if (sorted.length === 0 || suggest <= 0) return null;
  const unit = sorted.find((candidate) => candidate.contents <= suggest) ?? sorted[sorted.length - 1]!;
  return { qty: Math.ceil(suggest / unit.contents), unit };
}
