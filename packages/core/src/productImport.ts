/**
 * Membaca daftar barang dari file lama (Excel/CSV) yang sudah diubah jadi tabel sel.
 *
 * Mendukung dua bentuk:
 * - Tabel biasa: satu baris judul (Kode Stock, Nama Barang, Satuan, Harga Jual, ...) lalu satu barang per baris.
 * - Laporan "DAFTAR STOCK" dari program lama: baris kategori (satu sel saja) di antara barang,
 *   baris "Total Item ...", "Dicetak: ...", "Hal : 1 dari 55", dan judul yang bisa berulang tiap halaman.
 * - Ekspor "Satu Harga" / "Satuan" dari program kasir toko (judul KODEITEM, KODEBARCODE, NAMAITEM,
 *   HARGAJUAL, ...). Lihat `programColumns`.
 */

export type ImportCell = string | number | boolean | null | undefined;

/** Satuan besar dari file, mis. DUS isi 40, dengan harga untuk satu satuan itu. */
export interface ImportUnit {
  name: string;
  /** Isi dalam satuan terkecil, selalu lebih dari 1. */
  contents: number;
  price: number;
}

export interface ImportItem {
  /** Kode Stock; sama dengan barcode kemasan satuan terkecil bila berupa angka. */
  code: string;
  name: string;
  /** Satuan terkecil, huruf besar. */
  unit: string;
  category?: string;
  /** Barcode dari kolom tersendiri, atau kode itu sendiri bila berupa angka barcode. */
  barcode?: string;
  /** Modal per satuan, rupiah bulat. */
  cost?: number;
  /** Harga jual eceran per satuan, rupiah bulat. */
  price?: number;
  /** Stok awal dalam satuan terkecil. */
  stock?: number;
  /** Satuan besar: baris lain dengan kode yang sama dan kolom Isi lebih dari 1. */
  units?: ImportUnit[];
}

export interface ImportProblem {
  /** Nomor baris di file (mulai dari 1, seperti di Excel). */
  row: number;
  text: string;
}

export interface ImportColumns {
  code: number;
  name: number;
  unit?: number;
  contents?: number;
  barcode?: number;
  category?: number;
  cost?: number;
  price?: number;
  stock?: number;
}

export interface ImportParseResult {
  items: ImportItem[];
  /** Baris yang dilewati, dengan alasannya. */
  skipped: ImportProblem[];
  columns: ImportColumns | null;
  /** Kolom yang ditemukan, untuk ditampilkan ke pemilik. */
  found: (keyof ImportColumns)[];
  categories: string[];
}

const ALIASES: Record<keyof ImportColumns, string[]> = {
  code: ['kode stock', 'kode stok', 'kode barang', 'kode produk', 'kode item', 'kode', 'sku', 'plu'],
  name: ['nama barang', 'nama produk', 'nama item', 'nama', 'deskripsi', 'keterangan'],
  unit: ['satuan', 'satuan dasar', 'unit', 'kemasan'],
  contents: ['isi', 'isi satuan', 'konversi', 'faktor'],
  barcode: ['barcode', 'kode barcode'],
  category: ['kategori', 'golongan', 'kelompok', 'jenis'],
  cost: ['harga modal', 'harga beli', 'modal', 'hpp', 'harga pokok'],
  price: ['harga jual', 'harga eceran', 'harga', 'jual'],
  stock: ['stok awal', 'stock awal', 'stok', 'stock', 'jumlah', 'qty', 'saldo'],
};

const normalizeHeader = (text: string) =>
  text
    .toLowerCase()
    .replace(/[_.:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Isi sel sebagai teks rapi. Angka besar (barcode) tidak boleh jadi 8.99E+12. */
export function cellText(cell: ImportCell): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') {
    if (!Number.isFinite(cell)) return '';
    return Number.isInteger(cell) ? BigInt(cell).toString() : String(cell);
  }
  return String(cell).replace(/\s+/g, ' ').trim();
}

/**
 * Angka rupiah atau jumlah dari sel. "Rp 3.500", "3.500", "3,500", "3500,00" dan angka Excel
 * semuanya jadi 3500. Mengembalikan null bila kosong atau bukan angka.
 */
export function parseAmount(cell: ImportCell): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? Math.round(cell) : null;
  let text = cellText(cell).replace(/^rp\.?/i, '').replace(/\s/g, '');
  if (!text || text === '-') return null;
  // Buang sen di belakang: 3500,00 atau 3500.00
  text = text.replace(/[.,]\d{1,2}$/, '');
  text = text.replace(/[.,]/g, '');
  if (!/^-?\d+$/.test(text)) return null;
  return Number(text);
}

/**
 * File ekspor program kasir toko punya dua kode: KODEITEM (nomor urut program itu, mis. T1234) dan
 * KODEBARCODE. Di aplikasi ini kode barang = Kode Stock lama = isi KODEBARCODE, jadi KODEBARCODE yang
 * dipakai sebagai kode. Kolom STOK diabaikan karena hanya isian bawaan (semua 1000), dan JENIS
 * diabaikan karena isinya "umum" semua; kategori lama di server tetap dipakai.
 * File "Satuan" memakai SATUAN1, BARCODE1, HARGAJUAL1, dst; hanya satuan pertama yang dibaca.
 */
function programColumns(row: ImportCell[]): ImportColumns | null {
  const headers = row.map((cell) => cellText(cell).toUpperCase());
  if (!headers.includes('KODEITEM')) return null;
  const at = (...names: string[]) => {
    for (const name of names) {
      const index = headers.indexOf(name);
      if (index >= 0) return index;
    }
    return undefined;
  };
  const code = at('KODEBARCODE', 'BARCODE1');
  const name = at('NAMAITEM');
  if (code === undefined || name === undefined) return null;
  const columns: ImportColumns = { code, name };
  const unit = at('SATUAN', 'SATUAN1');
  const cost = at('HARGAPOKOK', 'HARGAPOKOK1');
  const price = at('HARGAJUAL', 'HARGAJUAL1');
  if (unit !== undefined) columns.unit = unit;
  if (cost !== undefined) columns.cost = cost;
  if (price !== undefined) columns.price = price;
  return columns;
}

function matchColumn(text: string): keyof ImportColumns | null {
  const header = normalizeHeader(text);
  if (!header) return null;
  for (const key of Object.keys(ALIASES) as (keyof ImportColumns)[]) {
    if (ALIASES[key].includes(header)) return key;
  }
  return null;
}

/** Mencari baris judul: baris pertama yang punya kolom kode dan nama. */
export function findHeader(grid: ImportCell[][]): { row: number; columns: ImportColumns } | null {
  for (let r = 0; r < Math.min(grid.length, 50); r += 1) {
    const program = programColumns(grid[r]!);
    if (program) return { row: r, columns: program };
    const found: Partial<ImportColumns> = {};
    grid[r]!.forEach((cell, c) => {
      const key = matchColumn(cellText(cell));
      if (key && found[key] === undefined) found[key] = c;
    });
    if (found.code !== undefined && found.name !== undefined) {
      return { row: r, columns: found as ImportColumns };
    }
  }
  return null;
}

const NOISE = [/^total item/i, /^dicetak/i, /^hal\s*:/i, /^daftar stock/i, /^daftar stok/i, /^daftar barang/i];

/** Barcode kemasan berupa 8 sampai 14 angka (EAN-8, UPC, EAN-13, ITF-14). */
export const looksLikeBarcode = (text: string) => /^\d{8,14}$/.test(text);

function normalizeUnit(text: string): string {
  const unit = text.toUpperCase().replace(/\.+$/, '').trim();
  return unit && unit !== '-' ? unit : 'PCS';
}

export function parseProductGrid(grid: ImportCell[][]): ImportParseResult {
  const header = findHeader(grid);
  if (!header) return { items: [], skipped: [], columns: null, found: [], categories: [] };
  const { columns } = header;
  const at = (row: ImportCell[], key: keyof ImportColumns) => {
    const index = columns[key];
    return index === undefined ? '' : cellText(row[index]);
  };
  const number = (row: ImportCell[], key: keyof ImportColumns) => {
    const index = columns[key];
    return index === undefined ? null : parseAmount(row[index]);
  };

  const items: ImportItem[] = [];
  const skipped: ImportProblem[] = [];
  const seen = new Map<string, number>();
  const categories = new Set<string>();
  // Satuan besar boleh ditulis sebelum atau sesudah satuan terkecilnya, jadi digabung di akhir.
  const bigUnits: { row: number; code: string; unit: ImportUnit }[] = [];
  let currentCategory: string | undefined;

  for (let r = header.row + 1; r < grid.length; r += 1) {
    const row = grid[r] ?? [];
    const filled = row.map(cellText).filter(Boolean);
    if (filled.length === 0) continue;
    const line = r + 1;

    // Judul yang berulang di tiap halaman.
    if (findHeader([row])) continue;
    if (filled.length === 1 && NOISE.some((pattern) => pattern.test(filled[0]!))) continue;

    const code = at(row, 'code');
    const rawName = at(row, 'name');
    const unitText = at(row, 'unit');
    const hasDetail =
      rawName !== '' ||
      unitText !== '' ||
      [columns.cost, columns.price, columns.stock].some((index) => index !== undefined && cellText(row[index]) !== '');

    // Baris kategori dalam laporan: hanya satu sel, tanpa nama dan satuan.
    if (filled.length === 1 && !hasDetail && columns.category === undefined) {
      currentCategory = filled[0]!.toUpperCase();
      continue;
    }

    if (!code) {
      skipped.push({ row: line, text: `${rawName || filled[0]}: kode kosong` });
      continue;
    }
    const contentsText = at(row, 'contents');
    const contents = contentsText ? number(row, 'contents') : 1;
    if (contents === null || contents < 1) {
      skipped.push({ row: line, text: `${code}: isi satuan "${contentsText}" bukan angka 1 atau lebih` });
      continue;
    }
    if (contents > 1) {
      const unitPrice = number(row, 'price');
      if (!unitText || unitText === '-') skipped.push({ row: line, text: `${code}: nama satuan isi ${contents} kosong` });
      else if (!unitPrice || unitPrice <= 0) skipped.push({ row: line, text: `${code}: harga ${unitText} kosong` });
      else bigUnits.push({ row: line, code, unit: { name: normalizeUnit(unitText), contents, price: unitPrice } });
      continue;
    }
    const earlier = seen.get(code.toUpperCase());
    if (earlier !== undefined) {
      skipped.push({ row: line, text: `${code}: kode sama dengan baris ${earlier}` });
      continue;
    }
    seen.set(code.toUpperCase(), line);

    const name = rawName && rawName !== '-' ? rawName : code;
    const category = (columns.category !== undefined ? at(row, 'category') : currentCategory)?.toUpperCase();
    const ownBarcode = at(row, 'barcode');
    const barcode = ownBarcode || (looksLikeBarcode(code) ? code : '');
    const cost = number(row, 'cost');
    const price = number(row, 'price');
    const stock = number(row, 'stock');

    const item: ImportItem = { code, name, unit: normalizeUnit(unitText) };
    if (category) {
      item.category = category;
      categories.add(category);
    }
    if (barcode) item.barcode = barcode;
    // Modal 0 dianggap kosong supaya modal yang sudah diisi di server tidak tertimpa nol.
    if (cost !== null && cost > 0) item.cost = cost;
    if (price !== null && price > 0) item.price = price;
    if (stock !== null) item.stock = stock;
    items.push(item);
  }

  const byCode = new Map(items.map((item) => [item.code.toUpperCase(), item]));
  for (const { row, code, unit } of bigUnits) {
    const item = byCode.get(code.toUpperCase());
    if (!item) skipped.push({ row, text: `${code}: satuan terkecil (isi 1) tidak ada di file` });
    else if (item.unit === unit.name || item.units?.some((u) => u.name === unit.name || u.contents === unit.contents)) {
      skipped.push({ row, text: `${code}: satuan ${unit.name} isi ${unit.contents} tercatat dua kali` });
    } else item.units = [...(item.units ?? []), unit];
  }
  skipped.sort((a, b) => a.row - b.row);

  const found = (Object.keys(columns) as (keyof ImportColumns)[]).filter((key) => columns[key] !== undefined);
  return { items, skipped, columns, found, categories: [...categories] };
}
