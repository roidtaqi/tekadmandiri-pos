import { describe, expect, it } from 'vitest';
import { priceWarning, readPriceEntry } from './priceScan';

describe('readPriceEntry', () => {
  it('membaca harga biasa, dengan atau tanpa titik', () => {
    expect(readPriceEntry('5000')).toEqual({ kind: 'harga', price: 5000 });
    expect(readPriceEntry(' Rp 1.250.000 ')).toEqual({ kind: 'harga', price: 1_250_000 });
  });

  it('menganggap barcode dan kode barang sebagai scan, bukan harga', () => {
    expect(readPriceEntry('8992222050418')).toEqual({ kind: 'scan', code: '8992222050418' });
    expect(readPriceEntry('12345670')).toEqual({ kind: 'scan', code: '12345670' });
    expect(readPriceEntry('a5677a')).toEqual({ kind: 'scan', code: 'a5677a' });
  });

  it('menolak harga yang tertempel barcode, kosong, nol, atau terlalu besar', () => {
    expect(readPriceEntry('50008992222050418').kind).toBe('salah');
    expect(readPriceEntry('').kind).toBe('salah');
    expect(readPriceEntry('0').kind).toBe('salah');
    expect(readPriceEntry('10.000.000').kind).toBe('salah');
  });
});

describe('priceWarning', () => {
  it('memperingatkan harga di bawah modal atau berubah jauh', () => {
    expect(priceWarning(5000, { price: 4500, cost: 3833 })).toBeNull();
    expect(priceWarning(3000, { price: 4500, cost: 3833 })).toContain('modal');
    expect(priceWarning(50_000, { price: 4500, cost: 0 })).toContain('jauh');
    expect(priceWarning(500, { price: 4500, cost: 0 })).toContain('jauh');
    expect(priceWarning(5000, { price: null, cost: 0 })).toBeNull();
  });
});
