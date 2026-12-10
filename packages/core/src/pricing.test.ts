import { describe, expect, it } from 'vitest';
import {
  PPN_MODE,
  calculatePpn,
  calculateSellingPrice,
  resolveMarginRule,
  roundToNearestIncrement,
  type MarginRule,
  type PpnMode,
} from './pricing';

describe('calculatePpn', () => {
  it('keeps cost unchanged for NO_PPN', () => {
    expect(calculatePpn(10_000, PPN_MODE.NO_PPN, 11)).toEqual({
      inputCost: 10_000,
      ppnMode: PPN_MODE.NO_PPN,
      ppnRatePercent: 11,
      baseCost: 10_000,
      ppnAmount: 0,
      finalCost: 10_000,
    });
  });

  it('adds PPN when supplier price excludes tax', () => {
    const result = calculatePpn(10_000, PPN_MODE.PPN_EXCLUDED, 11);

    expect(result.baseCost).toBe(10_000);
    expect(result.ppnAmount).toBe(1_100);
    expect(result.finalCost).toBe(11_100);
  });

  it('extracts PPN when supplier price includes tax', () => {
    const result = calculatePpn(11_100, PPN_MODE.PPN_INCLUDED, 11);

    expect(result.baseCost).toBe(10_000);
    expect(result.ppnAmount).toBe(1_100);
    expect(result.finalCost).toBe(11_100);
  });

  it('supports a configurable zero tax rate', () => {
    const excluded = calculatePpn(10_000, PPN_MODE.PPN_EXCLUDED, 0);
    const included = calculatePpn(10_000, PPN_MODE.PPN_INCLUDED, 0);

    expect(excluded.finalCost).toBe(10_000);
    expect(included.baseCost).toBe(10_000);
    expect(included.ppnAmount).toBe(0);
  });

  it('keeps rounded tax components internally consistent', () => {
    const result = calculatePpn(1, PPN_MODE.PPN_INCLUDED, 100);

    expect(result.baseCost + result.ppnAmount).toBe(result.finalCost);
    expect(result.finalCost).toBe(1);
  });

  it('rounds fractional rupiah inputs once at the domain boundary', () => {
    const result = calculatePpn(10_000.6, PPN_MODE.PPN_EXCLUDED, 11);

    expect(result.inputCost).toBe(10_001);
    expect(result.baseCost + result.ppnAmount).toBe(result.finalCost);
  });

  it('rejects invalid cost, rate, and runtime PPN mode', () => {
    expect(() => calculatePpn(0, PPN_MODE.NO_PPN, 11)).toThrow(/lebih dari 0/);
    expect(() => calculatePpn(Number.NaN, PPN_MODE.NO_PPN, 11)).toThrow(/lebih dari 0/);
    expect(() => calculatePpn(10_000, PPN_MODE.PPN_EXCLUDED, -1)).toThrow(/tidak boleh negatif/);
    expect(() => calculatePpn(10_000, 'INVALID' as PpnMode, 11)).toThrow(/tidak valid/);
  });
});

describe('roundToNearestIncrement', () => {
  it('uses nearest Rp1,000 with a Rp500 half-up boundary by default', () => {
    expect(roundToNearestIncrement(12_499)).toBe(12_000);
    expect(roundToNearestIncrement(12_500)).toBe(13_000);
    expect(roundToNearestIncrement(13_500)).toBe(14_000);
  });

  it('supports another positive integer increment', () => {
    expect(roundToNearestIncrement(12_249, 500)).toBe(12_000);
    expect(roundToNearestIncrement(12_250, 500)).toBe(12_500);
  });

  it('never turns a positive price into zero', () => {
    expect(roundToNearestIncrement(1)).toBe(1_000);
    expect(roundToNearestIncrement(499)).toBe(1_000);
    expect(roundToNearestIncrement(0)).toBe(0);
  });

  it('rejects invalid prices and increments', () => {
    expect(() => roundToNearestIncrement(-1)).toThrow(/tidak boleh negatif/);
    expect(() => roundToNearestIncrement(Number.POSITIVE_INFINITY)).toThrow(/tidak boleh negatif/);
    expect(() => roundToNearestIncrement(10_000, 0)).toThrow(/bilangan bulat positif/);
    expect(() => roundToNearestIncrement(10_000, 2.5)).toThrow(/bilangan bulat positif/);
  });
});

describe('calculateSellingPrice', () => {
  it('uses selling-price margin rather than cost markup', () => {
    const result = calculateSellingPrice(10_000, 20);

    expect(result.rawRecommendedPrice).toBe(12_500);
    expect(result.roundedRecommendedPrice).toBe(13_000);
    expect(result.profit).toBe(3_000);
    expect(result.actualMarginPercent).toBeCloseTo((3_000 / 13_000) * 100);
  });

  it('reports the target margin exactly when custom rounding needs no adjustment', () => {
    const result = calculateSellingPrice(10_000, 20, { roundingIncrement: 500 });

    expect(result.roundedRecommendedPrice).toBe(12_500);
    expect(result.profit).toBe(2_500);
    expect(result.actualMarginPercent).toBe(20);
  });

  it('keeps a low positive recommendation sellable', () => {
    const result = calculateSellingPrice(100, 20);

    expect(result.rawRecommendedPrice).toBe(125);
    expect(result.roundedRecommendedPrice).toBe(1_000);
    expect(result.roundedRecommendedPrice).toBeGreaterThan(0);
  });

  it('rejects invalid modal and target margin boundaries', () => {
    expect(() => calculateSellingPrice(0, 20)).toThrow(/lebih dari 0/);
    expect(() => calculateSellingPrice(10_000, 0)).toThrow(/kurang dari 100/);
    expect(() => calculateSellingPrice(10_000, -1)).toThrow(/kurang dari 100/);
    expect(() => calculateSellingPrice(10_000, 100)).toThrow(/kurang dari 100/);
    expect(() => calculateSellingPrice(10_000, Number.NaN)).toThrow(/kurang dari 100/);
  });
});

const marginRules: readonly MarginRule[] = [
  { id: 'default', ruleType: 'DEFAULT', marginPercent: 10, isActive: true },
  { id: 'category', ruleType: 'CATEGORY', referenceId: 'food', marginPercent: 15, isActive: true },
  { id: 'supplier', ruleType: 'SUPPLIER', referenceId: 'supplier-1', marginPercent: 20, isActive: true },
  { id: 'brand', ruleType: 'BRAND', referenceId: 'brand-1', marginPercent: 25, isActive: true },
  { id: 'product', ruleType: 'PRODUCT', referenceId: 'product-1', marginPercent: 30, isActive: true },
];

describe('resolveMarginRule', () => {
  const fullContext = {
    productId: 'product-1',
    brandId: 'brand-1',
    supplierId: 'supplier-1',
    categoryId: 'food',
    atDate: '2026-08-31',
  } as const;

  it('resolves PRODUCT above every broader rule', () => {
    expect(resolveMarginRule(marginRules, fullContext)?.id).toBe('product');
  });

  it('resolves BRAND above SUPPLIER and CATEGORY', () => {
    expect(resolveMarginRule(marginRules, { ...fullContext, productId: 'other' })?.id).toBe('brand');
  });

  it('resolves SUPPLIER above CATEGORY', () => {
    expect(resolveMarginRule(marginRules, {
      productId: 'other',
      supplierId: 'supplier-1',
      categoryId: 'food',
      atDate: '2026-08-31',
    })?.id).toBe('supplier');
  });

  it('falls through CATEGORY and then DEFAULT', () => {
    const category = resolveMarginRule(marginRules, {
      productId: 'other',
      categoryId: 'food',
      atDate: '2026-08-31',
    });
    const fallback = resolveMarginRule(marginRules, {
      productId: 'other',
      atDate: '2026-08-31',
    });

    expect(category?.id).toBe('category');
    expect(fallback?.id).toBe('default');
  });

  it('ignores inactive rules', () => {
    const rules: readonly MarginRule[] = [
      ...marginRules,
      {
        id: 'inactive-product',
        ruleType: 'PRODUCT',
        referenceId: 'inactive',
        marginPercent: 90,
        isActive: false,
      },
    ];

    expect(resolveMarginRule(rules, {
      productId: 'inactive',
      atDate: '2026-08-31',
    })?.id).toBe('default');
  });

  it('treats effective date boundaries as inclusive', () => {
    const seasonal: MarginRule = {
      id: 'seasonal',
      ruleType: 'PRODUCT',
      referenceId: 'seasonal-product',
      marginPercent: 40,
      effectiveFrom: '2026-08-01',
      effectiveUntil: '2026-08-31',
      isActive: true,
    };
    const rules = [...marginRules, seasonal];

    expect(resolveMarginRule(rules, {
      productId: 'seasonal-product',
      atDate: '2026-08-01',
    })?.id).toBe('seasonal');
    expect(resolveMarginRule(rules, {
      productId: 'seasonal-product',
      atDate: '2026-08-31',
    })?.id).toBe('seasonal');
    expect(resolveMarginRule(rules, {
      productId: 'seasonal-product',
      atDate: '2026-09-01',
    })?.id).toBe('default');
  });

  it('chooses the latest effective rule at equal specificity', () => {
    const rules: readonly MarginRule[] = [
      {
        id: 'older',
        ruleType: 'CATEGORY',
        referenceId: 'food',
        marginPercent: 15,
        effectiveFrom: '2026-01-01',
        updatedAt: 200,
        isActive: true,
      },
      {
        id: 'newer',
        ruleType: 'CATEGORY',
        referenceId: 'food',
        marginPercent: 22,
        effectiveFrom: '2026-08-01',
        updatedAt: 100,
        isActive: true,
      },
    ];

    expect(resolveMarginRule(rules, {
      productId: 'product-1',
      categoryId: 'food',
      atDate: '2026-08-31',
    })?.id).toBe('newer');
  });

  it('uses latest updatedAt when effective dates tie', () => {
    const rules: readonly MarginRule[] = [
      {
        id: 'old-update',
        ruleType: 'PRODUCT',
        referenceId: 'product-1',
        marginPercent: 20,
        effectiveFrom: '2026-08-01',
        updatedAt: 100,
        isActive: true,
      },
      {
        id: 'new-update',
        ruleType: 'PRODUCT',
        referenceId: 'product-1',
        marginPercent: 25,
        effectiveFrom: '2026-08-01',
        updatedAt: 200,
        isActive: true,
      },
    ];

    expect(resolveMarginRule(rules, fullContext)?.id).toBe('new-update');
  });

  it('returns null when no rule is applicable', () => {
    expect(resolveMarginRule([], fullContext)).toBeNull();
  });

  it('rejects invalid date ranges and invalid margins', () => {
    const invalidRange: MarginRule = {
      id: 'invalid-range',
      ruleType: 'DEFAULT',
      marginPercent: 10,
      effectiveFrom: '2026-09-01',
      effectiveUntil: '2026-08-01',
      isActive: true,
    };
    const invalidMargin: MarginRule = {
      id: 'invalid-margin',
      ruleType: 'DEFAULT',
      marginPercent: 100,
      isActive: true,
    };

    expect(() => resolveMarginRule([invalidRange], fullContext)).toThrow(/Rentang tanggal/);
    expect(() => resolveMarginRule([invalidMargin], fullContext)).toThrow(/kurang dari 100/);
  });
});
