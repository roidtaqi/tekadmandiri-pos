import type { ImportCell } from '@tm/core';

/**
 * Membaca file Excel (.xls, .xlsx) atau CSV menjadi tabel sel dari lembar pertama.
 * Pustaka Excel cukup besar, jadi baru dimuat saat pemilik memilih file.
 */
export async function readSheet(file: File): Promise<ImportCell[][]> {
  const XLSX = await import('@e965/xlsx');
  const isCsv = /\.(csv|txt)$/i.test(file.name);
  // CSV dibaca apa adanya supaya barcode berawalan 0 tidak berubah jadi angka.
  const book = isCsv
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const first = book.SheetNames[0];
  if (!first) return [];
  return XLSX.utils.sheet_to_json<ImportCell[]>(book.Sheets[first]!, { header: 1, raw: true, defval: '' });
}

export interface ExportRow {
  code: string;
  name: string;
  unit: string | null;
  category: string | null;
  cost: number;
  price: number | null;
}

/** Mengunduh daftar barang sebagai Excel dengan kolom yang bisa langsung diimpor lagi. */
export async function downloadProducts(rows: ExportRow[], fileName: string) {
  const XLSX = await import('@e965/xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Kode Stock', 'Nama Barang', 'Satuan', 'Kategori', 'Harga Beli', 'Harga Jual'],
    // Kode disimpan sebagai teks supaya angka 0 di depan barcode tidak hilang.
    ...rows.map((row) => [row.code, row.name, row.unit ?? '', row.category ?? '', row.cost || '', row.price ?? '']),
  ]);
  sheet['!cols'] = [{ wch: 16 }, { wch: 40 }, { wch: 8 }, { wch: 24 }, { wch: 12 }, { wch: 12 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Daftar Barang');
  XLSX.writeFile(book, fileName);
}
