import { resolveUnitPrice } from './tiers';
import type { Product, Rupiah } from './types';

export interface CartLine {
  /** Kunci baris: produk + satuan. Scan barang yang sama menambah jumlah. */
  key: string;
  product: Product;
  unitIndex: number;
  qty: number;
}

export interface Cart {
  lines: CartLine[];
  /** Kunci baris yang terakhir diubah, untuk disorot di layar. */
  lastKey: string | null;
}

export interface PricedLine extends CartLine {
  unitName: string;
  unitPrice: Rupiah;
  subtotal: Rupiah;
  isWholesale: boolean;
  /** Jumlah dalam satuan terkecil, untuk mengurangi stok. */
  baseQty: number;
  hasPrice: boolean;
}

export interface CartSummary {
  lines: PricedLine[];
  itemCount: number;
  total: Rupiah;
  /** Baris yang belum punya harga; transaksi tidak boleh dibayar. */
  missingPrice: PricedLine[];
}

export const MAX_QTY = 9_999;

export const emptyCart: Cart = { lines: [], lastKey: null };

export function lineKey(productId: string, unitIndex: number): string {
  return `${productId}:${unitIndex}`;
}

function clampQty(qty: number): number {
  if (!Number.isFinite(qty)) return 1;
  return Math.min(MAX_QTY, Math.max(0, Math.floor(qty)));
}

/** Menambah barang. Bila produk+satuan sudah ada, jumlahnya bertambah. */
export function addItem(cart: Cart, product: Product, unitIndex = 0, qty = 1): Cart {
  if (!product.units[unitIndex]) throw new Error('Satuan tidak ditemukan.');
  const key = lineKey(product.id, unitIndex);
  const existing = cart.lines.find((line) => line.key === key);
  if (existing) {
    return {
      lines: cart.lines.map((line) =>
        line.key === key ? { ...line, qty: clampQty(line.qty + qty) } : line,
      ),
      lastKey: key,
    };
  }
  return {
    lines: [...cart.lines, { key, product, unitIndex, qty: clampQty(qty) || 1 }],
    lastKey: key,
  };
}

/** Mengubah jumlah. Jumlah 0 atau kurang menghapus baris. */
export function setQty(cart: Cart, key: string, qty: number): Cart {
  const next = clampQty(qty);
  if (next === 0) return removeLine(cart, key);
  return {
    lines: cart.lines.map((line) => (line.key === key ? { ...line, qty: next } : line)),
    lastKey: key,
  };
}

export function changeQty(cart: Cart, key: string, delta: number): Cart {
  const line = cart.lines.find((item) => item.key === key);
  if (!line) return cart;
  return setQty(cart, key, line.qty + delta);
}

export function removeLine(cart: Cart, key: string): Cart {
  const lines = cart.lines.filter((line) => line.key !== key);
  return { lines, lastKey: lines.at(-1)?.key ?? null };
}

export function priceLine(line: CartLine): PricedLine {
  const unit = line.product.units[line.unitIndex];
  if (!unit) throw new Error('Satuan tidak ditemukan.');
  const resolved = resolveUnitPrice(unit, line.qty);
  const unitPrice = resolved?.unitPrice ?? 0;
  return {
    ...line,
    unitName: unit.name,
    unitPrice,
    subtotal: unitPrice * line.qty,
    isWholesale: resolved?.isWholesale ?? false,
    baseQty: line.qty * unit.contents,
    hasPrice: resolved !== null,
  };
}

export function summarizeCart(cart: Cart): CartSummary {
  const lines = cart.lines.map(priceLine);
  return {
    lines,
    itemCount: lines.reduce((sum, line) => sum + line.qty, 0),
    total: lines.reduce((sum, line) => sum + line.subtotal, 0),
    missingPrice: lines.filter((line) => !line.hasPrice),
  };
}

export interface ScanInput {
  /** Jumlah yang diketik sebelum tanda bintang, atau 1 bila tidak ada. */
  qty: number;
  /** Barcode atau nama barang sesudah tanda bintang (boleh kosong bila belum di-scan). */
  code: string;
  /** true bila kasir mengetik jumlah di depan, misalnya "12*". */
  hasQty: boolean;
}

/**
 * Membaca isi kolom scan. "12*089686010947" berarti 12 barang itu sekaligus.
 * Tanpa bintang, jumlahnya 1. Jumlah 0 atau di atas MAX_QTY ditolak (qty 0).
 */
export function parseScanInput(text: string): ScanInput {
  const trimmed = text.trim();
  const match = /^(\d{1,5})\s*\*\s*(.*)$/.exec(trimmed);
  if (!match) return { qty: 1, code: trimmed, hasQty: false };
  const qty = Number(match[1]);
  return { qty: qty >= 1 && qty <= MAX_QTY ? qty : 0, code: match[2]!.trim(), hasQty: true };
}

export interface CartPreview {
  /** Nama beberapa barang pertama, sesuai urutan scan. */
  names: string[];
  /** Jumlah jenis barang lain yang tidak ikut disebut. */
  more: number;
  /** Banyak jenis barang (baris) di keranjang. */
  kinds: number;
}

/** Ringkasan singkat keranjang untuk daftar transaksi ditahan. */
export function previewCart(cart: Cart, maxNames = 3): CartPreview {
  const names = cart.lines.slice(0, maxNames).map((line) => line.product.name);
  return { names, more: Math.max(0, cart.lines.length - names.length), kinds: cart.lines.length };
}
