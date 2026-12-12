import { describe, expect, it } from 'vitest';
import { normalizeProductDraft, validateProductDraft, type ProductDraft } from './productEdit';

const good: ProductDraft = {
  code: '089686010947',
  name: 'Indomie Goreng',
  category: 'mie instan',
  cost: 2800,
  isActive: true,
  units: [
    { name: 'dus', contents: 40, barcode: '8996001600146', tiers: [{ minQty: 1, price: 118000 }] },
    { name: ' pcs ', contents: 1, tiers: [{ minQty: 10, price: 3300 }, { minQty: 1, price: 3500 }] },
  ],
};

describe('ubah barang', () => {
  it('menerima barang yang benar dan merapikannya', () => {
    expect(validateProductDraft(good)).toEqual([]);
    const tidy = normalizeProductDraft(good);
    expect(tidy.category).toBe('MIE INSTAN');
    expect(tidy.units.map((unit) => unit.name)).toEqual(['PCS', 'DUS']);
    expect(tidy.units[0]!.tiers.map((tier) => tier.minQty)).toEqual([1, 10]);
  });

  it('boleh tanpa harga, tapi harga grosir butuh harga eceran', () => {
    expect(validateProductDraft({ ...good, units: [{ name: 'PCS', contents: 1, tiers: [] }] })).toEqual([]);
    expect(
      validateProductDraft({ ...good, units: [{ name: 'PCS', contents: 1, tiers: [{ minQty: 10, price: 3300 }] }] }),
    ).toEqual(['Satuan PCS: Harus ada harga untuk pembelian 1.']);
  });

  it('menolak satuan kembar, tanpa satuan terkecil, dan barcode ganda', () => {
    const errors = validateProductDraft({
      ...good,
      name: ' ',
      units: [
        { name: 'DUS', contents: 40, barcode: '123', tiers: [] },
        { name: 'dus', contents: 40, barcode: '123', tiers: [] },
      ],
    });
    expect(errors).toEqual([
      'Nama barang wajib diisi.',
      'Harus ada tepat satu satuan terkecil (isi 1).',
      'Satuan DUS dipakai lebih dari sekali.',
      'Dua satuan punya isi yang sama (40).',
      'Barcode 123 dipakai lebih dari sekali.',
    ]);
  });
});
