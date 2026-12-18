import { describe, expect, it } from 'vitest';
import { avgCostAfterReceive, countedTotal, formatStock, reorderAdvice, suggestInUnit } from './stock';

const units = [
  { name: 'PCS', contents: 1 },
  { name: 'DUS', contents: 40 },
];

describe('modal rata-rata setelah barang datang', () => {
  it('menimbang modal lama dan harga beli baru', () => {
    // 40 pcs modal 2.900 + 40 pcs dibeli total 120.000 (3.000/pcs) -> 2.950
    expect(avgCostAfterReceive(40, 2900, 40, 120_000)).toBe(2950);
  });

  it('memakai harga beli baru bila stok lama habis atau modal belum ada', () => {
    expect(avgCostAfterReceive(-5, 2900, 40, 120_000)).toBe(3000);
    expect(avgCostAfterReceive(100, 0, 40, 120_000)).toBe(3000);
  });

  it('tidak mengubah modal bila harga beli tidak diisi', () => {
    expect(avgCostAfterReceive(40, 2900, 40, null)).toBe(2900);
  });
});

describe('hitung stok', () => {
  it('menjumlah hitungan beberapa satuan', () => {
    expect(countedTotal([{ contents: 40, qty: 2 }, { contents: 1, qty: 5 }])).toBe(85);
  });

  it('menulis stok dengan satuan besar', () => {
    expect(formatStock(85, units)).toBe('2 DUS 5 PCS');
    expect(formatStock(80, units)).toBe('2 DUS');
    expect(formatStock(7, units)).toBe('7 PCS');
    expect(formatStock(0, units)).toBe('0 PCS');
    expect(formatStock(-3, units)).toBe('-3 PCS');
  });
});

describe('perlu dibeli', () => {
  it('stok cukup lama tidak perlu dibeli', () => {
    // laku 30 dalam 30 hari = 1/hari, stok 20 = cukup 20 hari
    expect(reorderAdvice({ stock: 20, minStock: 0, sold: 30 })).toMatchObject({ needed: false, daysLeft: 20 });
  });

  it('stok kurang dari 7 hari penjualan perlu dibeli untuk 14 hari', () => {
    // 3/hari, stok 12 = 4 hari; target 42 -> beli 30
    expect(reorderAdvice({ stock: 12, minStock: 0, sold: 90 })).toMatchObject({
      needed: true,
      reason: 'cepat-habis',
      suggest: 30,
    });
  });

  it('stok habis atau minus dan masih laku perlu dibeli', () => {
    expect(reorderAdvice({ stock: -4, minStock: 0, sold: 30 })).toMatchObject({ needed: true, reason: 'habis', suggest: 14 });
  });

  it('barang tidak laku tanpa batas minimum tidak masuk daftar walau stok nol', () => {
    expect(reorderAdvice({ stock: 0, minStock: 0, sold: 0 }).needed).toBe(false);
  });

  it('batas minimum manual ikut dipakai', () => {
    expect(reorderAdvice({ stock: 10, minStock: 10, sold: 0 })).toMatchObject({
      needed: true,
      reason: 'di-bawah-batas',
      suggest: 10,
    });
    expect(reorderAdvice({ stock: 11, minStock: 10, sold: 0 }).needed).toBe(false);
  });

  it('saran beli ditulis dalam satuan besar bila cukup banyak', () => {
    expect(suggestInUnit(30, [{ name: 'PCS', contents: 1 }, { name: 'DUS', contents: 24 }])).toEqual({
      qty: 2,
      unit: { name: 'DUS', contents: 24 },
    });
    expect(suggestInUnit(10, units)).toEqual({ qty: 10, unit: { name: 'PCS', contents: 1 } });
    expect(suggestInUnit(0, units)).toBeNull();
  });
});
