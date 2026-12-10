import { assertRupiah } from './money';
import type { PaymentMethod, Rupiah } from './types';

export interface PaymentPart {
  method: PaymentMethod;
  amount: Rupiah;
}

export interface PaymentResult {
  /** Bagian yang dicatat. Tunai dicatat sebesar yang menutup tagihan, bukan uang yang diterima. */
  parts: PaymentPart[];
  cashReceived: Rupiah;
  change: Rupiah;
  /** Laci dibuka bila ada uang tunai. */
  opensDrawer: boolean;
}

/**
 * Pembayaran: kasir mengisi uang tunai yang diterima. Bila kurang dari total,
 * sisanya ditagih lewat QRIS atau transfer (pembayaran gabungan).
 * Bila tunai >= total, sisanya kembalian.
 */
export function settlePayment(
  total: Rupiah,
  cashReceived: Rupiah,
  remainderMethod: Exclude<PaymentMethod, 'CASH'> | null,
): PaymentResult {
  assertRupiah(total, 'Total');
  assertRupiah(cashReceived, 'Uang tunai');

  if (cashReceived >= total) {
    return {
      parts: total > 0 ? [{ method: 'CASH', amount: total }] : [],
      cashReceived,
      change: cashReceived - total,
      opensDrawer: cashReceived > 0,
    };
  }

  if (remainderMethod === null) {
    throw new Error('Uang tunai kurang dari total belanja.');
  }

  const parts: PaymentPart[] = [];
  if (cashReceived > 0) parts.push({ method: 'CASH', amount: cashReceived });
  parts.push({ method: remainderMethod, amount: total - cashReceived });
  return { parts, cashReceived, change: 0, opensDrawer: cashReceived > 0 };
}

/**
 * Pecahan uang kertas yang biasa dipakai pembeli. Koin 100, 200, 500 dan
 * Rp1.000 sengaja tidak dipakai karena jarang dipakai untuk membayar.
 */
export const CASH_NOTES: readonly Rupiah[] = [2_000, 5_000, 10_000, 20_000, 50_000, 100_000];

const UNIT = 1_000;
const LARGEST = 100_000;
/** Pembeli jarang menyerahkan lebih dari 4 lembar pecahan di bawah Rp100.000. */
const MAX_SMALL_NOTES = 4;

/**
 * Jumlah lembar paling sedikit di bawah Rp100.000 untuk membentuk `amount`
 * dari pecahan `notes` (lembar Rp100.000 tidak dihitung). Infinity bila tidak bisa.
 */
function smallNotesNeeded(amount: Rupiah, notes: readonly Rupiah[]): number {
  if (amount % UNIT !== 0) return Infinity;
  const small = notes.filter((note) => note < LARGEST).map((note) => note / UNIT);
  const useLargest = notes.includes(LARGEST);
  // Cukup cek bagian kecil sampai dua lembar Rp100.000; sisanya pasti lembar Rp100.000.
  const maxSmall = Math.min(amount, (amount % LARGEST) + 2 * LARGEST) / UNIT;
  const best = new Array<number>(maxSmall + 1).fill(Infinity);
  best[0] = 0;
  for (let value = 1; value <= maxSmall; value++) {
    for (const step of small) {
      if (step <= value && best[value - step]! + 1 < best[value]!) best[value] = best[value - step]! + 1;
    }
  }
  let result = Infinity;
  for (let part = maxSmall; part >= 0; part--) {
    const rest = amount / UNIT - part;
    if (rest % (LARGEST / UNIT) !== 0 || (rest > 0 && !useLargest)) continue;
    result = Math.min(result, best[part]!);
  }
  return result;
}

/**
 * Tombol uang cepat di layar bayar, dihitung dari total belanja.
 *
 * Isinya Uang Pas, lalu semua jumlah yang wajar diserahkan pembeli:
 * - tumpukan uang kertas yang tidak berlebihan, yaitu bila satu lembar mana
 *   pun diambil, uangnya sudah kurang (sama dengan: hanya memakai lembaran
 *   yang nilainya lebih besar dari kelebihan S - total);
 * - paling banyak 4 lembar di bawah Rp100.000.
 *
 * Contoh total Rp37.500: 40.000, 50.000, 100.000 (dan 39.000 = 20+10+5+2+2 tidak,
 * karena 5 lembar). Total Rp63.000: 64.000, 65.000, 70.000, 80.000, 100.000.
 */
export function quickCashOptions(total: Rupiah, limit = 8): Rupiah[] {
  if (!Number.isSafeInteger(total) || total <= 0) return [];
  const options: Rupiah[] = [total];
  const first = Math.floor(total / UNIT) * UNIT + UNIT;

  for (let amount = first; amount < total + LARGEST && options.length < limit; amount += UNIT) {
    const excess = amount - total;
    const notes = CASH_NOTES.filter((note) => note > excess);
    if (smallNotesNeeded(amount, notes) <= MAX_SMALL_NOTES) options.push(amount);
  }
  return options;
}
