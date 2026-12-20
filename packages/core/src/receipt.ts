import { formatNumber } from './money';
import type { PaymentPart } from './payment';
import type { PaymentMethod, Rupiah } from './types';

/** Lebar bawaan: printer 58 mm dengan font A ESC/POS, 32 karakter per baris. */
export const RECEIPT_WIDTH = 32;

export type ReceiptAlign = 'left' | 'center' | 'right';

/**
 * Baris struk yang sudah siap cetak. Aplikasi kasir (Rust) menerjemahkan
 * baris ini ke perintah ESC/POS; layar memakainya untuk pratinjau.
 */
export type ReceiptLine =
  | { kind: 'text'; text: string; align?: ReceiptAlign; bold?: boolean; large?: boolean }
  | { kind: 'divider' }
  | { kind: 'logo' }
  | { kind: 'feed'; lines: number };

export interface ReceiptStore {
  name: string;
  address: string;
  phone: string;
  footer: string;
  hasLogo: boolean;
  /** Huruf per baris, diatur admin di Pengaturan Alat (misalnya 33 untuk Epson TM-U220). */
  width?: number;
}

export interface ReceiptItem {
  name: string;
  qty: number;
  unitName: string;
  unitPrice: Rupiah;
  subtotal: Rupiah;
  isWholesale: boolean;
}

export interface ReceiptData {
  store: ReceiptStore;
  receiptNumber: string;
  cashierName: string;
  createdAt: Date;
  items: ReceiptItem[];
  total: Rupiah;
  payments: PaymentPart[];
  cashReceived: Rupiah;
  change: Rupiah;
  reprint?: boolean;
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Tunai',
  QRIS: 'QRIS',
  TRANSFER: 'Transfer',
};

/** Struk printer thermal tidak punya huruf beraksen; ganti dengan ASCII. */
export function toPrintable(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, '?');
}

/** Memecah teks panjang menjadi beberapa baris tanpa memotong kata bila bisa. */
export function wrap(text: string, width = RECEIPT_WIDTH): string[] {
  const words = toPrintable(text).trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    let rest = word;
    while (rest.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    if (!current) current = rest;
    else if (current.length + 1 + rest.length <= width) current += ` ${rest}`;
    else {
      lines.push(current);
      current = rest;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Kiri dan kanan dalam satu baris; bagian kiri dipotong bila tidak muat. */
export function leftRight(left: string, right: string, width = RECEIPT_WIDTH): string {
  const r = toPrintable(right);
  const space = Math.max(1, width - r.length);
  const l = toPrintable(left).slice(0, space - 1);
  return l + ' '.repeat(width - l.length - r.length) + r;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatReceiptDate(date: Date): string {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`;
}

export function buildReceipt(data: ReceiptData): ReceiptLine[] {
  const lines: ReceiptLine[] = [];
  const text = (value: string, extra: Partial<Omit<Extract<ReceiptLine, { kind: 'text' }>, 'kind'>> = {}) =>
    lines.push({ kind: 'text', text: value, ...extra });

  const width = data.store.width ?? RECEIPT_WIDTH;
  const wrapW = (value: string) => wrap(value, width);
  const lr = (left: string, right: string) => leftRight(left, right, width);

  if (data.store.hasLogo) lines.push({ kind: 'logo' });
  for (const line of wrapW(data.store.name)) text(line, { align: 'center', bold: true });
  for (const line of wrapW(data.store.address)) text(line, { align: 'center' });
  if (data.store.phone.trim()) text(`HP ${data.store.phone.trim()}`, { align: 'center' });
  if (data.reprint) text('*** CETAK ULANG ***', { align: 'center', bold: true });
  lines.push({ kind: 'divider' });

  text(lr('No', data.receiptNumber));
  text(lr('Tgl', formatReceiptDate(data.createdAt)));
  text(lr('Kasir', data.cashierName));
  lines.push({ kind: 'divider' });

  for (const item of data.items) {
    for (const nameLine of wrapW(item.name)) text(nameLine);
    const qtyText = `  ${item.qty} ${item.unitName} x ${formatNumber(item.unitPrice)}${item.isWholesale ? ' G' : ''}`;
    text(lr(qtyText, formatNumber(item.subtotal)));
  }
  lines.push({ kind: 'divider' });

  text(lr('TOTAL', formatNumber(data.total)), { bold: true });
  for (const part of data.payments) {
    const amount = part.method === 'CASH' ? data.cashReceived : part.amount;
    text(lr(METHOD_LABEL[part.method], formatNumber(amount)));
  }
  if (data.change > 0) text(lr('Kembali', formatNumber(data.change)), { bold: true });
  const itemCount = data.items.reduce((sum, item) => sum + item.qty, 0);
  text(`${itemCount} barang`);
  if (data.items.some((item) => item.isWholesale)) text('G = harga grosir');
  lines.push({ kind: 'divider' });

  for (const line of wrapW(data.store.footer)) text(line, { align: 'center' });
  lines.push({ kind: 'feed', lines: 3 });
  return lines;
}

/** Teks polos struk (32 kolom), untuk pratinjau di layar dan tes. */
export function receiptToText(lines: readonly ReceiptLine[], width = RECEIPT_WIDTH): string {
  const out: string[] = [];
  for (const line of lines) {
    switch (line.kind) {
      case 'logo':
        out.push('[LOGO]'.padStart(Math.floor((width + 6) / 2)));
        break;
      case 'divider':
        out.push('-'.repeat(width));
        break;
      case 'feed':
        break;
      case 'text': {
        const t = line.text.slice(0, width);
        if (line.align === 'center') out.push(' '.repeat(Math.floor((width - t.length) / 2)) + t);
        else if (line.align === 'right') out.push(t.padStart(width));
        else out.push(t);
      }
    }
  }
  return out.map((l) => l.trimEnd()).join('\n');
}
