import { describe, expect, it } from 'vitest';
import { changedUnits, describePriceChange, retailPrice, type UnitPrices } from './priceApproval';

const now: UnitPrices[] = [
  { unitId: 'pcs', unit: 'PCS', contents: 1, tiers: [{ minQty: 12, price: 3300 }, { minQty: 1, price: 3500 }] },
  { unitId: 'dus', unit: 'DUS', contents: 40, tiers: [{ minQty: 1, price: 150000 }] },
];

describe('persetujuan harga', () => {
  it('hanya satuan yang harganya berubah yang diajukan', () => {
    const next: UnitPrices[] = [
      { ...now[0]!, tiers: [{ minQty: 1, price: 3500 }, { minQty: 12, price: 3300 }] },
      { ...now[1]!, tiers: [{ minQty: 1, price: 155000 }] },
    ];
    expect(changedUnits(now, next)).toEqual([{ ...now[1]!, tiers: [{ minQty: 1, price: 155000 }] }]);
  });

  it('satuan baru tanpa harga lama ikut diajukan', () => {
    const next: UnitPrices[] = [{ unitId: 'pak', unit: 'PAK', contents: 5, tiers: [{ minQty: 1, price: 17000 }] }];
    expect(changedUnits(now, next)).toHaveLength(1);
    expect(changedUnits(now, [])).toEqual([]);
  });

  it('ringkasan mudah dibaca', () => {
    const next: UnitPrices[] = [
      { ...now[0]!, tiers: [{ minQty: 1, price: 3700 }, { minQty: 12, price: 3400 }] },
      { unitId: 'pak', unit: 'PAK', contents: 5, tiers: [{ minQty: 1, price: 17000 }] },
    ];
    expect(describePriceChange(now, next)).toBe(
      'PCS Rp3.500 → Rp3.700 (+1 harga grosir), PAK belum ada harga → Rp17.000',
    );
    expect(retailPrice([])).toBeNull();
  });
});
