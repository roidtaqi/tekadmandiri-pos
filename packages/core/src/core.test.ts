import { describe, expect, it } from 'vitest';
import { addItem, changeQty, emptyCart, parseScanInput, previewCart, removeLine, setQty, summarizeCart } from './cart';
import { aqua, indomie, noPrice } from './fixtures';
import { formatRupiah, parseRupiah } from './money';
import { quickCashOptions, settlePayment } from './payment';
import { buildReceipt, leftRight, receiptToText, wrap } from './receipt';
import { buildSearchIndex, searchProducts } from './search';
import { buildBarcodeIndex, nextTier, resolveUnitPrice, validateTiers } from './tiers';

const pcs = indomie.units[0]!;

describe('money', () => {
  it('formats and parses rupiah', () => {
    expect(formatRupiah(150000)).toBe('Rp150.000');
    expect(formatRupiah(-2500)).toBe('-Rp2.500');
    expect(parseRupiah('Rp 50.000')).toBe(50_000);
    expect(parseRupiah('')).toBe(0);
  });
});

describe('harga bertingkat', () => {
  it('picks the tier by quantity', () => {
    expect(resolveUnitPrice(pcs, 1)).toMatchObject({ unitPrice: 3_500, isWholesale: false });
    expect(resolveUnitPrice(pcs, 11)).toMatchObject({ unitPrice: 3_500, isWholesale: false });
    expect(resolveUnitPrice(pcs, 12)).toMatchObject({ unitPrice: 3_300, isWholesale: true });
    expect(resolveUnitPrice(pcs, 48)).toMatchObject({ unitPrice: 3_200, isWholesale: true });
  });

  it('returns null without tiers and tells the next tier', () => {
    expect(resolveUnitPrice(noPrice.units[0]!, 1)).toBeNull();
    expect(nextTier(pcs, 5)).toEqual({ minQty: 12, price: 3_300 });
    expect(nextTier(pcs, 48)).toBeNull();
  });

  it('validates tiers', () => {
    expect(validateTiers([{ minQty: 1, price: 1000 }])).toEqual([]);
    expect(validateTiers([{ minQty: 6, price: 1000 }])).toContain('Harus ada harga untuk pembelian 1.');
    expect(validateTiers([{ minQty: 1, price: 0 }, { minQty: 1, price: 5 }]).length).toBe(2);
  });

  it('indexes barcodes per unit and the stock code', () => {
    const index = buildBarcodeIndex([indomie, aqua]);
    expect(index.get('189686010944')).toMatchObject({ unitIndex: 1 });
    expect(index.get('089686010947')).toMatchObject({ unitIndex: 0 });
    expect(index.get('8886008101053')?.product.id).toBe('p-aqua');
  });
});

describe('keranjang', () => {
  it('merges scans of the same item and switches to wholesale price', () => {
    let cart = emptyCart;
    for (let i = 0; i < 12; i++) cart = addItem(cart, indomie);
    const summary = summarizeCart(cart);
    expect(summary.lines).toHaveLength(1);
    expect(summary.lines[0]).toMatchObject({ qty: 12, unitPrice: 3_300, subtotal: 39_600, isWholesale: true });
  });

  it('keeps different units as separate lines and counts base quantity', () => {
    let cart = addItem(emptyCart, indomie, 0, 2);
    cart = addItem(cart, indomie, 1);
    const summary = summarizeCart(cart);
    expect(summary.lines.map((l) => l.baseQty)).toEqual([2, 40]);
    expect(summary.total).toBe(7_000 + 150_000);
    expect(cart.lastKey).toBe('p-indomie:1');
  });

  it('changes, removes and flags missing prices', () => {
    let cart = addItem(emptyCart, aqua);
    cart = changeQty(cart, 'p-aqua:0', 2);
    expect(summarizeCart(cart).total).toBe(12_000);
    cart = setQty(cart, 'p-aqua:0', 0);
    expect(cart.lines).toHaveLength(0);
    cart = addItem(cart, noPrice);
    expect(summarizeCart(cart).missingPrice).toHaveLength(1);
    expect(removeLine(cart, 'p-baru:0').lines).toHaveLength(0);
  });
});

describe('transaksi ditahan', () => {
  it('names the first items in scan order and counts the rest', () => {
    let cart = addItem(emptyCart, indomie);
    cart = addItem(cart, aqua);
    expect(previewCart(cart)).toEqual({ names: [indomie.name, aqua.name], more: 0, kinds: 2 });
    cart = addItem(cart, indomie, 1);
    cart = addItem(cart, noPrice);
    expect(previewCart(cart, 2)).toEqual({ names: [indomie.name, aqua.name], more: 2, kinds: 4 });
    expect(previewCart(emptyCart)).toEqual({ names: [], more: 0, kinds: 0 });
  });
});

describe('jumlah sebelum scan', () => {
  it('reads a quantity typed before the barcode', () => {
    expect(parseScanInput('12*089686010947')).toEqual({ qty: 12, code: '089686010947', hasQty: true });
    expect(parseScanInput(' 3 * indomie ')).toEqual({ qty: 3, code: 'indomie', hasQty: true });
    expect(parseScanInput('089686010947')).toEqual({ qty: 1, code: '089686010947', hasQty: false });
    expect(parseScanInput('12*')).toEqual({ qty: 12, code: '', hasQty: true });
  });

  it('rejects zero and absurd quantities', () => {
    expect(parseScanInput('0*089686010947').qty).toBe(0);
    expect(parseScanInput('99999*089686010947').qty).toBe(0);
  });
});

describe('pembayaran', () => {
  it('computes change for cash', () => {
    expect(settlePayment(37_500, 50_000, null)).toEqual({
      parts: [{ method: 'CASH', amount: 37_500 }],
      cashReceived: 50_000,
      change: 12_500,
      opensDrawer: true,
    });
  });

  it('splits cash and QRIS', () => {
    expect(settlePayment(37_500, 20_000, 'QRIS').parts).toEqual([
      { method: 'CASH', amount: 20_000 },
      { method: 'QRIS', amount: 17_500 },
    ]);
    const qrisOnly = settlePayment(37_500, 0, 'QRIS');
    expect(qrisOnly.parts).toEqual([{ method: 'QRIS', amount: 37_500 }]);
    expect(qrisOnly.opensDrawer).toBe(false);
  });

  it('refuses short cash without another method', () => {
    expect(() => settlePayment(37_500, 20_000, null)).toThrow('kurang');
  });

  it('suggests quick cash buttons', () => {
    expect(quickCashOptions(37_500)).toEqual([37_500, 40_000, 50_000, 100_000]);
    expect(quickCashOptions(63_000)).toEqual([63_000, 64_000, 65_000, 70_000, 80_000, 100_000]);
    expect(quickCashOptions(7_500)).toEqual([7_500, 8_000, 9_000, 10_000, 20_000, 50_000, 100_000]);
    expect(quickCashOptions(18_500)).toEqual([18_500, 19_000, 20_000, 50_000, 100_000]);
    expect(quickCashOptions(235_000)).toEqual([235_000, 240_000, 250_000, 300_000]);
    expect(quickCashOptions(0)).toEqual([]);
  });

  it('only suggests piles of notes where every note is needed', () => {
    for (const total of [1_500, 12_300, 37_500, 63_000, 99_900, 148_000, 1_234_500]) {
      for (const amount of quickCashOptions(total, 50).slice(1)) {
        expect(amount).toBeGreaterThan(total);
        expect(amount % 1_000).toBe(0);
        expect(amount - total).toBeLessThan(100_000);
      }
    }
  });
});

describe('struk 58 mm', () => {
  it('wraps and aligns to 32 columns', () => {
    expect(leftRight('TOTAL', '39.600')).toHaveLength(32);
    expect(wrap('Kopi Kapal Api Special Mix 25 gram isi 10 sachet')).toEqual([
      'Kopi Kapal Api Special Mix 25',
      'gram isi 10 sachet',
    ]);
  });

  it('builds a full receipt', () => {
    const lines = buildReceipt({
      store: { name: 'Toko Tekad Mandiri', address: 'Jl. Contoh No. 1', phone: '0812-0000-0000', footer: 'Terima kasih, selamat belanja kembali', hasLogo: true },
      receiptNumber: 'TM-20261210-0001',
      cashierName: 'Siti',
      createdAt: new Date(2026, 11, 10, 9, 5),
      items: [{ name: 'Indomie Goreng 85g', qty: 12, unitName: 'PCS', unitPrice: 3_300, subtotal: 39_600, isWholesale: true }],
      total: 39_600,
      payments: [{ method: 'CASH', amount: 39_600 }],
      cashReceived: 50_000,
      change: 10_400,
    });
    const text = receiptToText(lines);
    for (const row of text.split('\n')) expect(row.length).toBeLessThanOrEqual(32);
    expect(text).toContain('No              TM-20261210-0001');
    expect(text).toContain('  12 PCS x 3.300 G        39.600');
    expect(text).toContain('Tunai                     50.000');
    expect(text).toContain('Kembali                   10.400');
    expect(text).toContain('G = harga grosir');
  });

  it('follows the width set for the printer (Epson TM-U220: 33 or 40)', () => {
    const lines = buildReceipt({
      store: { name: 'Tekad Mandiri', address: '', phone: '', footer: 'Terima kasih', hasLogo: false, width: 40 },
      receiptNumber: 'TM-20261220-0001',
      cashierName: 'Siti',
      createdAt: new Date(2026, 11, 20, 9, 5),
      items: [{ name: 'Indomie Goreng 85g', qty: 1, unitName: 'PCS', unitPrice: 3_300, subtotal: 3_300, isWholesale: false }],
      total: 3_300,
      payments: [{ method: 'CASH', amount: 3_300 }],
      cashReceived: 5_000,
      change: 1_700,
    });
    const text = receiptToText(lines, 40);
    expect(text).toContain('TOTAL' + ' '.repeat(30) + '3.300');
    for (const row of text.split('\n')) expect(row.length).toBeLessThanOrEqual(40);
  });
});

describe('cari barang', () => {
  const index = buildSearchIndex([indomie, aqua, noPrice]);
  it('matches word prefixes, codes and one typo', () => {
    expect(searchProducts(index, 'indo gor').map((p) => p.id)).toEqual(['p-indomie']);
    expect(searchProducts(index, '8886008').map((p) => p.id)).toEqual(['p-aqua']);
    expect(searchProducts(index, 'indomei').map((p) => p.id)).toEqual(['p-indomie']);
    expect(searchProducts(index, '')).toEqual([]);
  });
});
