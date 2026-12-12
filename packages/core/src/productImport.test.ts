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
