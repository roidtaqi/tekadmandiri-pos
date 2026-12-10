import type { Rupiah } from './types';

const formatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

/** 15000 -> "Rp15.000"; -2500 -> "-Rp2.500". */
export function formatRupiah(value: Rupiah): string {
  const sign = value < 0 ? '-' : '';
  return `${sign}Rp${formatter.format(Math.abs(Math.round(value)))}`;
}

/** 15000 -> "15.000" (tanpa "Rp", untuk struk dan kolom sempit). */
export function formatNumber(value: number): string {
  return formatter.format(Math.round(value));
}

/**
 * Membaca angka rupiah yang diketik kasir: "50.000", "50000", "Rp 50.000".
 * Hanya digit yang dipakai. Kosong atau tanpa digit menghasilkan 0.
 */
export function parseRupiah(input: string): Rupiah {
  const digits = input.replace(/\D/g, '');
  if (digits === '') return 0;
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : 0;
}

export function assertRupiah(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} harus berupa rupiah bulat dan tidak negatif.`);
  }
}
