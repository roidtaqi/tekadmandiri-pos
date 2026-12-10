import type { Rupiah } from './types';

/**
 * Aturan shift (disetujui Roid, 10 Desember 2026). Aplikasi kasir (Rust)
 * menegakkan aturan yang sama; di sini untuk tampilan dan tes.
 */

/** Pecahan yang dihitung saat tutup shift, dari besar ke kecil (uang kertas lalu koin). */
export const COUNT_DENOMINATIONS: readonly Rupiah[] = [
  100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100,
];

/** Selisih kas di atas ini butuh PIN admin saat tutup shift. */
export const ADMIN_APPROVAL_DIFFERENCE: Rupiah = 20_000;

export type NoteCount = Partial<Record<string, number>>;

export function countTotal(notes: NoteCount): Rupiah {
  let total = 0;
  for (const denomination of COUNT_DENOMINATIONS) {
    const count = notes[String(denomination)] ?? 0;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Jumlah lembar harus bilangan bulat, tidak minus.');
    total += denomination * count;
  }
  return total;
}

export interface CashCheck {
  difference: Rupiah;
  /** Uang lebih (+) atau kurang (-). */
  kind: 'pas' | 'lebih' | 'kurang';
  needsReason: boolean;
  needsAdminPin: boolean;
}

/** Membandingkan hasil hitungan dengan seharusnya. */
export function checkCash(counted: Rupiah, expected: Rupiah, adminLimit = ADMIN_APPROVAL_DIFFERENCE): CashCheck {
  const difference = counted - expected;
  return {
    difference,
    kind: difference === 0 ? 'pas' : difference > 0 ? 'lebih' : 'kurang',
    needsReason: difference !== 0,
    needsAdminPin: Math.abs(difference) > adminLimit,
  };
}

/** Cek saat buka shift: hasil hitungan kasir dibanding uang yang ditinggal shift sebelumnya. */
export function checkOpening(counted: Rupiah, previousDrawer: Rupiah | null): CashCheck {
  if (previousDrawer === null) return { difference: 0, kind: 'pas', needsReason: false, needsAdminPin: false };
  return { ...checkCash(counted, previousDrawer, Number.POSITIVE_INFINITY) };
}

export function isValidPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}
