import { formatRupiah } from '@tm/core';

export { formatRupiah };

const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/** "2026-12-12" -> Date lokal tanpa geser zona waktu. */
function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

export function longDay(day: string): string {
  const date = parseDay(day);
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

export function dayInitial(day: string): string {
  return DAYS[parseDay(day).getDay()]!.slice(0, 1);
}

export function shortDay(day: string): string {
  const date = parseDay(day);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** "2026-12-12T14:32" -> "14.32" */
export function clock(stamp: string | null): string {
  return stamp ? stamp.slice(11, 16).replace(':', '.') : '';
}

export function addDays(day: string, n: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + n);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Selisih menit antara dua cap waktu lokal toko. */
export function minutesBetween(a: string, b: string): number {
  return (Date.parse(`${b}Z`) - Date.parse(`${a}Z`)) / 60_000;
}

export const METHOD_LABEL: Record<string, string> = { CASH: 'Tunai', QRIS: 'QRIS', TRANSFER: 'Transfer' };

/** Cap waktu ISO (UTC) -> "18 Des 15.20" menurut jam HP. */
export function stampLabel(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${pad(date.getHours())}.${pad(date.getMinutes())}`;
}
