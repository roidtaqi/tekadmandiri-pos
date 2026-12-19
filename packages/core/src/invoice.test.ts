import { describe, expect, it } from 'vitest';
import { calculateInvoiceLine, parseDiscounts, parsePercent, profitOf, resolveProfit, suggestSellingPrice, supplierKey, type ProfitRule } from './invoice';

describe('calculateInvoiceLine', () => {
  it('menghitung contoh Marjan: karton isi 12, diskon 2%, PPN 11% belum termasuk', () => {
    const line = calculateInvoiceLine({ price: 244_865, qty: 1, contents: 12, discounts: [2], cut: 0, ppnMode: 'PPN_EXCLUDED', ppnRatePercent: 11 });
    expect(line.costPerBase).toBe(22_197);
    expect(line.net).toBe(239_968);
    expect(suggestSellingPrice(line.costPerBase, 16, 500)).toBe(26_500);
  });

  it('menghitung Marjan Squash dengan pembulatan 500', () => {
    const line = calculateInvoiceLine({ price: 134_324, qty: 1, contents: 12, discounts: [2], cut: 0, ppnMode: 'PPN_EXCLUDED', ppnRatePercent: 11 });
    expect(line.costPerBase).toBe(12_176);
    expect(suggestSellingPrice(line.costPerBase, 16, 500)).toBe(14_500);
  });

  it('harga sudah termasuk PPN tidak ditambah lagi', () => {
    const line = calculateInvoiceLine({ price: 288_000, qty: 1, contents: 40, discounts: [], cut: 0, ppnMode: 'PPN_INCLUDED', ppnRatePercent: 11 });
    expect(line.ppnAdded).toBe(0);
    expect(line.costPerBase).toBe(7_200);
  });

  it('diskon bertingkat dipotong berurutan, lalu potongan rupiah', () => {
    const line = calculateInvoiceLine({ price: 100_000, qty: 2, contents: 10, discounts: [10, 5], cut: 1_000, ppnMode: 'NO_PPN', ppnRatePercent: 0 });
    // 200.000 -10% = 180.000, -5% = 171.000, -1.000 = 170.000
    expect(line.net).toBe(170_000);
    expect(line.discount).toBe(30_000);
    expect(line.costPerUnit).toBe(85_000);
    expect(line.costPerBase).toBe(8_500);
  });

  it('menolak potongan yang melebihi harga', () => {
    expect(() => calculateInvoiceLine({ price: 1_000, qty: 1, contents: 1, discounts: [], cut: 1_000, ppnMode: 'NO_PPN', ppnRatePercent: 0 })).toThrow();
  });
});

describe('isian', () => {
  it('membaca diskon bertingkat', () => {
    expect(parseDiscounts('')).toEqual([]);
    expect(parseDiscounts('2')).toEqual([2]);
    expect(parseDiscounts('2 + 1%')).toEqual([2, 1]);
    expect(parseDiscounts('2,5')).toEqual([2.5]);
    expect(parseDiscounts('dua')).toBeNull();
    expect(parseDiscounts('100')).toBeNull();
  });

  it('membaca persen', () => {
    expect(parsePercent('16')).toBe(16);
    expect(parsePercent('12,5%')).toBe(12.5);
    expect(parsePercent('')).toBeNull();
  });

  it('merapikan nama pemasok', () => {
    expect(supplierKey('  PT  Puji Surya ')).toBe('pt puji surya');
  });
});

describe('resolveProfit', () => {
  const rules: ProfitRule[] = [
    { kind: 'DEFAULT', ref: null, percent: 20 },
    { kind: 'CATEGORY', ref: 'minuman', percent: 18 },
    { kind: 'SUPPLIER', ref: 'pt puji surya indah', percent: 16 },
    { kind: 'PRODUCT', ref: 'p1', percent: 25 },
  ];

  it('barang > pemasok > kategori > umum', () => {
    expect(resolveProfit(rules, { productId: 'p1', categoryId: 'minuman', supplier: 'PT Puji Surya Indah' })).toEqual({ percent: 25, from: 'PRODUCT' });
    expect(resolveProfit(rules, { productId: 'p2', categoryId: 'minuman', supplier: 'pt  puji surya indah' })).toEqual({ percent: 16, from: 'SUPPLIER' });
    expect(resolveProfit(rules, { productId: 'p2', categoryId: 'minuman', supplier: null })).toEqual({ percent: 18, from: 'CATEGORY' });
    expect(resolveProfit(rules, { productId: 'p2', categoryId: null, supplier: 'Lain' })).toEqual({ percent: 20, from: 'DEFAULT' });
    expect(resolveProfit([], { productId: 'p2', categoryId: null, supplier: null })).toBeNull();
  });

  it('untung dihitung dari harga jual', () => {
    expect(profitOf(10_000, 7_500)).toEqual({ profit: 2_500, percent: 25 });
  });

  it('pembulatan ribuan: sisa 500 ke atas naik, kurang turun', () => {
    expect(suggestSellingPrice(22_197, 16, 1_000)).toBe(26_000);
    expect(suggestSellingPrice(7_500, 25, 1_000)).toBe(10_000);
  });
});
