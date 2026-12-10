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

const NOTES: readonly Rupiah[] = [5_000, 10_000, 20_000, 50_000, 100_000];

/**
 * Tombol uang cepat di layar bayar: Uang Pas, lalu nominal pecahan yang
 * masuk akal (lebih dari total), misalnya total 37.500 -> 40.000, 50.000, 100.000.
 */
export function quickCashOptions(total: Rupiah, limit = 4): Rupiah[] {
  if (total <= 0) return [];
  const options = new Set<Rupiah>([total]);

  for (const note of NOTES) {
    const roundedUp = Math.ceil(total / note) * note;
    if (roundedUp > total) options.add(roundedUp);
  }

  return [...options].sort((a, b) => a - b).slice(0, limit);
}
