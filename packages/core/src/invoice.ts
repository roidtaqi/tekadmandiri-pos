/**
 * Kalkulator faktur pemasok untuk admin/pemilik: dari harga di faktur (biasanya per karton)
 * dihitung modal per satuan terkecil setelah diskon bertingkat, potongan rupiah, dan PPN,
 * lalu disarankan harga jual dari persen untung. Semua uang rupiah bulat.
 */
import { calculateSellingPrice, resolveMarginRule, type MarginRule, type PpnMode } from './pricing';

export interface InvoiceLineInput {
  /** Harga di faktur per satuan beli (misalnya per karton). */
  price: number;
  /** Jumlah satuan beli di faktur. */
  qty: number;
  /** Isi satu satuan beli dalam satuan terkecil, misalnya karton isi 12 botol. */
  contents: number;
  /** Diskon persen bertingkat, dipotong berurutan: [2, 1] = 2% lalu 1% dari sisanya. */
  discounts: number[];
  /** Potongan rupiah untuk seluruh baris, dipotong setelah diskon persen. */
  cut: number;
  ppnMode: PpnMode;
  /** Persen PPN. Faktur 2025 ke atas: 12% x DPP 11/12, sama dengan 11% dari harga. */
  ppnRatePercent: number;
}

export interface InvoiceLineResult {
  /** Harga x jumlah sebelum potongan. */
  gross: number;
  /** Jumlah semua diskon persen dan potongan rupiah. */
  discount: number;
  /** Setelah diskon dan potongan, sebelum PPN ditambahkan. */
  net: number;
  /** PPN yang ditambahkan (0 bila tanpa PPN atau harga sudah termasuk PPN). */
  ppnAdded: number;
  /** Total yang dibayar untuk baris ini. */
  total: number;
  /** Modal per satuan beli (misalnya per karton), dibulatkan ke rupiah. */
  costPerUnit: number;
  /** Modal per satuan terkecil, dibulatkan ke rupiah. */
  costPerBase: number;
}

function assertNumber(value: number, label: string, min: number): void {
  if (!Number.isFinite(value) || value < min) throw new Error(`${label} tidak valid.`);
}

/** Menghitung satu baris faktur. Pembulatan hanya di akhir supaya tidak menumpuk selisih. */
export function calculateInvoiceLine(input: InvoiceLineInput): InvoiceLineResult {
  assertNumber(input.price, 'Harga di faktur', 1);
  assertNumber(input.qty, 'Jumlah', 1);
  assertNumber(input.contents, 'Isi per satuan', 1);
  assertNumber(input.cut, 'Potongan rupiah', 0);
  assertNumber(input.ppnRatePercent, 'Persen PPN', 0);
  for (const percent of input.discounts) {
    if (!Number.isFinite(percent) || percent < 0 || percent >= 100) {
      throw new Error('Diskon harus di antara 0 dan kurang dari 100%.');
    }
  }

  const gross = input.price * input.qty;
  let afterPercent = gross;
  for (const percent of input.discounts) afterPercent *= 1 - percent / 100;
  const net = afterPercent - input.cut;
  if (net <= 0) throw new Error('Potongan lebih besar dari harga.');

  const ppnAdded = input.ppnMode === 'PPN_EXCLUDED' ? net * (input.ppnRatePercent / 100) : 0;
  const total = net + ppnAdded;
  const baseQty = input.qty * input.contents;

  return {
    gross: Math.round(gross),
    discount: Math.round(gross - net),
    net: Math.round(net),
    ppnAdded: Math.round(ppnAdded),
    total: Math.round(total),
    costPerUnit: Math.round(total / input.qty),
    costPerBase: Math.max(1, Math.round(total / baseQty)),
  };
}

/**
 * Membaca isian diskon bertingkat: "2" -> [2], "2+1" -> [2, 1], "2,5" -> [2.5].
 * Kosong -> []. Mengembalikan null bila ada bagian yang bukan angka.
 */
export function parseDiscounts(text: string): number[] | null {
  const trimmed = text.replace(/%/g, '').replace(/\s/g, '');
  if (!trimmed) return [];
  const parts = trimmed.split('+');
  const values: number[] = [];
  for (const part of parts) {
    if (!/^\d+([.,]\d+)?$/.test(part)) return null;
    const value = Number(part.replace(',', '.'));
    if (value >= 100) return null;
    if (value > 0) values.push(value);
  }
  return values;
}

/** Membaca persen seperti "16" atau "12,5". Null bila bukan angka. */
export function parsePercent(text: string): number | null {
  const trimmed = text.replace(/%/g, '').replace(/\s/g, '');
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return null;
  return Number(trimmed.replace(',', '.'));
}

/** Nama pemasok untuk dicocokkan dengan aturan untung: huruf kecil, spasi dirapikan. */
export function supplierKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Aturan persen untung yang disimpan toko. Nama pemasok disimpan sebagai supplierKey. */
export interface ProfitRule {
  kind: 'DEFAULT' | 'CATEGORY' | 'SUPPLIER' | 'PRODUCT';
  /** Id kategori, supplierKey pemasok, atau id barang. Kosong untuk DEFAULT. */
  ref: string | null;
  percent: number;
}

export interface ProfitContext {
  productId: string;
  categoryId: string | null;
  supplier: string | null;
}

export interface ResolvedProfit {
  percent: number;
  /** Asal persen: barang, pemasok, kategori, atau umum toko. */
  from: ProfitRule['kind'];
}

/** Persen untung yang dipakai: barang > pemasok > kategori > umum. Null bila tidak ada aturan. */
export function resolveProfit(rules: readonly ProfitRule[], context: ProfitContext): ResolvedProfit | null {
  const marginRules: MarginRule[] = rules
    .filter((rule) => rule.percent > 0 && rule.percent < 100)
    .map((rule, index) => ({
      id: String(index),
      ruleType: rule.kind,
      referenceId: rule.ref ?? undefined,
      marginPercent: rule.percent,
      isActive: true,
    }));
  const found = resolveMarginRule(marginRules, {
    productId: context.productId,
    categoryId: context.categoryId ?? undefined,
    supplierId: context.supplier ? supplierKey(context.supplier) : undefined,
  });
  return found ? { percent: found.marginPercent, from: found.ruleType as ProfitRule['kind'] } : null;
}

/**
 * Saran harga jual untuk satu satuan: modal satuan / (1 - untung), lalu dibulatkan
 * ke kelipatan `rounding` terdekat (sisa setengah ke atas naik, kurang dari setengah turun).
 */
export function suggestSellingPrice(unitCost: number, percent: number, rounding: number): number {
  return calculateSellingPrice(unitCost, percent, { roundingIncrement: rounding }).roundedRecommendedPrice;
}

/** Untung per satuan dan persennya dari harga jual (bukan dari modal). */
export function profitOf(price: number, unitCost: number): { profit: number; percent: number } {
  const profit = price - unitCost;
  return { profit, percent: price > 0 ? (profit / price) * 100 : 0 };
}
