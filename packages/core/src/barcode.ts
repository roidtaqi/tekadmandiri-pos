/**
 * Kode yang perlu dicoba untuk satu hasil scan kamera, urut dari yang paling mungkin.
 * Barcode 12 angka (UPC-A) dibaca sebagian alat sebagai 13 angka dengan 0 di depan, dan barcode
 * dus 14 angka bisa berisi barcode biasa dengan 0 di depan. Di daftar barang bisa tercatat salah satunya.
 */
export function barcodeCandidates(scanned: string): string[] {
  const code = scanned.trim();
  if (!code) return [];
  if (/^0\d{12,13}$/.test(code)) return [code, code.slice(1)];
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  return [code];
}
