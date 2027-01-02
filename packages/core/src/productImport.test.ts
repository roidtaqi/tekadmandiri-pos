import { describe, expect, it } from 'vitest';
import { cellText, parseAmount, parseProductGrid } from './productImport';

// Tiruan kecil laporan "DAFTAR STOCK" dari program lama (kolom B, D, I).
const report = [
  ['', '', '', '', 'DAFTAR STOCK', '', '', '', ''],
  ['', 'Kode Stock', '', 'Nama Barang', '', '', '', '', 'Satuan'],
  ['', 'MINUMAN', '', '', '', '', '', '', ''],
  ['', 'AIR MINERAL', '', '', '', '', '', '', ''],
  ['', 'LE MINERALE GALONG', '', '-', '', '', '', '', 'PCS'],
  ['', '8993200664993', '', ' CIMORY BANANA', '', '', '', '', 'pcs'],
  ['', 'Total Item  AIR MINERAL: 2', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', 'Hal : 1 dari 2', '', ''],
  ['', 'Kode Stock', '', 'Nama Barang', '', '', '', '', 'Satuan'],
  ['', 'KOPI', '', '', '', '', '', '', ''],
  ['', '8991002101104', '', 'KAPAL API 165G', '', '', '', '', 'BKS.'],
  ['', '8993200664993', '', 'CIMORY LAGI', '', '', '', '', 'PCS'],
  ['', '', '', 'TANPA KODE', '', '', '', '', 'PCS'],
  ['', 'Dicetak: 22/10/2021 16:55:05', '', '', '', '', '', '', ''],
];

describe('impor daftar barang', () => {
  it('membaca laporan DAFTAR STOCK dengan kategori di antara barang', () => {
    const result = parseProductGrid(report);
    expect(result.found).toEqual(['code', 'name', 'unit']);
    expect(result.items).toEqual([
      { code: 'LE MINERALE GALONG', name: 'LE MINERALE GALONG', unit: 'PCS', category: 'AIR MINERAL' },
      { code: '8993200664993', name: 'CIMORY BANANA', unit: 'PCS', category: 'AIR MINERAL', barcode: '8993200664993' },
      { code: '8991002101104', name: 'KAPAL API 165G', unit: 'BKS', category: 'KOPI', barcode: '8991002101104' },
    ]);
    expect(result.categories).toEqual(['AIR MINERAL', 'KOPI']);
    expect(result.skipped.map((problem) => problem.row)).toEqual([12, 13]);
    expect(result.skipped[0]!.text).toContain('baris 6');
  });

  it('membaca tabel biasa dengan harga, modal, stok, dan kategori', () => {
    const result = parseProductGrid([
      ['Kode', 'Nama Barang', 'Satuan', 'Kategori', 'Harga Beli', 'Harga Jual', 'Stok'],
      [8992761111113, 'Aqua 600ml', 'btl', 'Minuman', 'Rp 2.800', '3.500', 24],
      ['GULA1', 'Gula 1kg', '', 'Sembako', 14000.4, 'abc', ''],
    ]);
    expect(result.items).toEqual([
      {
        code: '8992761111113',
        name: 'Aqua 600ml',
        unit: 'BTL',
        category: 'MINUMAN',
        barcode: '8992761111113',
        cost: 2800,
        price: 3500,
        stock: 24,
      },
      { code: 'GULA1', name: 'Gula 1kg', unit: 'PCS', category: 'SEMBAKO', cost: 14000 },
    ]);
  });

  it('membaca ekspor Satu Harga dari program kasir toko: kode dari KODEBARCODE, stok dan jenis diabaikan', () => {
    const result = parseProductGrid([
      ['TIPE', 'O', '=> PENTING JANGAN HAPUS BARIS INI'],
      // prettier-ignore
      ['KODEITEM', 'KODEBARCODE', 'NAMAITEM', 'JENIS', 'MEREK', 'SATUAN', 'HARGAPOKOK', 'HARGAJUAL', 'STOK', 'STOKMIN', 'TIPE', 'KETERANGAN'],
      ['T02', 'HASPARI KU', ' KUE KACANG', 'umum', null, 'PCS', 0, 40000, 1000, 0, '1', 'KETERANGAN'],
      ['T03', '8993175548915', ' NABATI GRAKER', 'umum', null, 'PCS', 0, 7000, 1000, 0, '1', 'KETERANGAN'],
      ['T4575', 'T4575', 'OVALE FACIAL LOT. LEMON 100ML', 'umum', null, 'BTL', 19000, 21000, 1000, 0, '1', 'KETERANGAN'],
      ['T3105', '8999999055721', 'WALLS CORNETTO POPCORN', 'umum', null, 'PCS', 0, 0, 1000, 0, '1', 'KETERANGAN'],
    ]);
    expect(result.found).toEqual(['code', 'name', 'unit', 'cost', 'price']);
    expect(result.items).toEqual([
      { code: 'HASPARI KU', name: 'KUE KACANG', unit: 'PCS', price: 40000 },
      { code: '8993175548915', name: 'NABATI GRAKER', unit: 'PCS', barcode: '8993175548915', price: 7000 },
      { code: 'T4575', name: 'OVALE FACIAL LOT. LEMON 100ML', unit: 'BTL', cost: 19000, price: 21000 },
      { code: '8999999055721', name: 'WALLS CORNETTO POPCORN', unit: 'PCS', barcode: '8999999055721' },
    ]);
  });

  it('membaca ekspor Satuan dari program kasir toko lewat satuan pertama', () => {
    const result = parseProductGrid([
      ['TIPE', 'S', '=> PENTING JANGAN HAPUS BARIS INI'],
      // prettier-ignore
      ['KODEITEM', 'NAMAITEM', 'JENIS', 'MEREK', 'SATUAN1', 'SATUAN2', 'BARCODE1', 'BARCODE2', 'KONVERSI1', 'HARGAPOKOK1', 'HARGAJUAL1', 'STOK'],
      ['T69', 'CLEO MINERAL 6L', 'umum', null, 'GLN', null, 'CLEO6', null, 1, 0, 0, 1000],
    ]);
    expect(result.items).toEqual([{ code: 'CLEO6', name: 'CLEO MINERAL 6L', unit: 'GLN' }]);
  });

  it('menggabungkan baris satuan besar ke barangnya lewat kolom Isi', () => {
    const result = parseProductGrid([
      ['Kode Stock', 'Nama Barang', 'Satuan', 'Isi', 'Harga Jual'],
      ['8999909000629', '234 KRETEK', 'SLOP', 10, 205000],
      ['8999909000629', '234 KRETEK', 'BKS', 1, 21000],
      ['POP1', 'POP ICE', 'RTG', '', 10000],
      ['POP1', 'POP ICE', 'DUS', 25, 235000],
      ['POP1', 'POP ICE', 'PAK', 5, 49000],
      ['POP1', 'POP ICE', 'BOX', 5, 48000],
      ['POP1', 'POP ICE', 'KARUNG', 50, ''],
      ['HILANG', 'TANPA SATUAN KECIL', 'DUS', 12, 9000],
    ]);
    expect(result.items).toEqual([
      {
        code: '8999909000629',
        name: '234 KRETEK',
        unit: 'BKS',
        barcode: '8999909000629',
        price: 21000,
        units: [{ name: 'SLOP', contents: 10, price: 205000 }],
      },
      {
        code: 'POP1',
        name: 'POP ICE',
        unit: 'RTG',
        price: 10000,
        units: [
          { name: 'DUS', contents: 25, price: 235000 },
          { name: 'PAK', contents: 5, price: 49000 },
        ],
      },
    ]);
    expect(result.skipped.map((s) => s.row)).toEqual([7, 8, 9]);
  });

  it('mengembalikan kosong bila tidak ada kolom kode dan nama', () => {
    expect(parseProductGrid([['a', 'b'], ['1', '2']]).columns).toBeNull();
  });

  it('mengubah angka dan teks dengan aman', () => {
    expect(cellText(8993200664993)).toBe('8993200664993');
    expect(parseAmount('3.500,00')).toBe(3500);
    expect(parseAmount('3,500')).toBe(3500);
    expect(parseAmount('-')).toBeNull();
  });
});
