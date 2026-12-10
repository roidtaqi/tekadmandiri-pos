// Disalin dari roidtaqi/tm-pos (src/domain/pricing.ts) beserta tesnya.
// Kalkulator modal (PPN supplier) dan saran harga jual untuk admin/pemilik.

export const PPN_MODE = {
  NO_PPN: 'NO_PPN',
  PPN_EXCLUDED: 'PPN_EXCLUDED',
  PPN_INCLUDED: 'PPN_INCLUDED',
} as const;

export type PpnMode = (typeof PPN_MODE)[keyof typeof PPN_MODE];

export interface PpnCalculation {
  inputCost: number;
  ppnMode: PpnMode;
  ppnRatePercent: number;
  baseCost: number;
  ppnAmount: number;
  finalCost: number;
}

export interface PriceCalculationOptions {
  roundingIncrement?: number;
}

export interface PriceCalculation {
  finalCost: number;
  targetMarginPercent: number;
  rawRecommendedPrice: number;
  roundedRecommendedPrice: number;
  roundingIncrement: number;
  profit: number;
  actualMarginPercent: number;
}

export type MarginRuleType = 'PRODUCT' | 'BRAND' | 'SUPPLIER' | 'CATEGORY' | 'DEFAULT';

export interface MarginRule {
  id: string;
  ruleType: MarginRuleType;
  referenceId?: string;
  marginPercent: number;
  effectiveFrom?: string;
  effectiveUntil?: string;
  updatedAt?: number;
  isActive: boolean;
}

export interface MarginRuleContext {
  productId: string;
  brandId?: string;
  supplierId?: string;
  categoryId?: string;
  atDate?: string | Date;
}

const DEFAULT_ROUNDING_INCREMENT = 1_000;

const RULE_SPECIFICITY: Readonly<Record<MarginRuleType, number>> = {
  DEFAULT: 1,
  CATEGORY: 2,
  SUPPLIER: 3,
  BRAND: 4,
  PRODUCT: 5,
};

function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} harus lebih dari 0.`);
  }
}

function assertValidMargin(marginPercent: number): void {
  if (!Number.isFinite(marginPercent) || marginPercent <= 0 || marginPercent >= 100) {
    throw new Error('Margin harus lebih dari 0 dan kurang dari 100%.');
  }
}

function toRupiah(value: number): number {
  return Math.round(value);
}

/**
 * Menghitung modal setelah PPN supplier. Seluruh nilai uang disimpan sebagai
 * rupiah bulat dan baseCost + ppnAmount selalu sama dengan finalCost.
 */
export function calculatePpn(
  inputCost: number,
  ppnMode: PpnMode,
  ppnRatePercent: number,
): PpnCalculation {
  assertFinitePositive(inputCost, 'Harga modal');
  if (!Number.isFinite(ppnRatePercent) || ppnRatePercent < 0) {
    throw new Error('Rate PPN tidak boleh negatif.');
  }

  const normalizedInputCost = Math.max(1, toRupiah(inputCost));
  let baseCost: number;
  let ppnAmount: number;
  let finalCost: number;

  switch (ppnMode) {
    case PPN_MODE.NO_PPN:
      baseCost = normalizedInputCost;
      ppnAmount = 0;
      finalCost = normalizedInputCost;
      break;
    case PPN_MODE.PPN_EXCLUDED:
      baseCost = normalizedInputCost;
      ppnAmount = toRupiah(baseCost * (ppnRatePercent / 100));
      finalCost = baseCost + ppnAmount;
      break;
    case PPN_MODE.PPN_INCLUDED:
      finalCost = normalizedInputCost;
      baseCost = toRupiah(finalCost / (1 + ppnRatePercent / 100));
      ppnAmount = finalCost - baseCost;
      break;
    default:
      throw new Error('Mode PPN tidak valid.');
  }

  return {
    inputCost: normalizedInputCost,
    ppnMode,
    ppnRatePercent,
    baseCost,
    ppnAmount,
    finalCost,
  };
}

/**
 * Pembulatan half-up ke increment terdekat. Nol tetap nol, sedangkan harga
 * positif selalu menghasilkan sedikitnya satu increment agar tidak menjadi 0.
 */
export function roundToNearestIncrement(
  price: number,
  increment = DEFAULT_ROUNDING_INCREMENT,
): number {
  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Harga pembulatan tidak boleh negatif.');
  }
  if (!Number.isSafeInteger(increment) || increment <= 0) {
    throw new Error('Increment pembulatan harus bilangan bulat positif.');
  }
  if (price === 0) {
    return 0;
  }

  const rounded = Math.floor(price / increment + 0.5) * increment;
  if (!Number.isSafeInteger(rounded)) {
    throw new Error('Hasil pembulatan berada di luar rentang angka aman.');
  }

  return Math.max(increment, rounded);
}

/**
 * Margin dihitung dari harga jual, bukan markup dari modal:
 * harga jual = modal final / (1 - target margin).
 */
export function calculateSellingPrice(
  finalCost: number,
  targetMarginPercent: number,
  options: PriceCalculationOptions = {},
): PriceCalculation {
  assertFinitePositive(finalCost, 'Modal final');
  assertValidMargin(targetMarginPercent);

  const normalizedFinalCost = Math.max(1, toRupiah(finalCost));
  const roundingIncrement = options.roundingIncrement ?? DEFAULT_ROUNDING_INCREMENT;
  const rawRecommendedPrice = normalizedFinalCost / (1 - targetMarginPercent / 100);
  const roundedRecommendedPrice = roundToNearestIncrement(rawRecommendedPrice, roundingIncrement);
  const profit = roundedRecommendedPrice - normalizedFinalCost;
  const actualMarginPercent = (profit / roundedRecommendedPrice) * 100;

  return {
    finalCost: normalizedFinalCost,
    targetMarginPercent,
    rawRecommendedPrice,
    roundedRecommendedPrice,
    roundingIncrement,
    profit,
    actualMarginPercent,
  };
}

function dateKey(value: string | Date): number {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error('Tanggal aturan margin tidak valid.');
    }
    return value.getFullYear() * 10_000 + (value.getMonth() + 1) * 100 + value.getDate();
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Tanggal aturan margin harus berformat YYYY-MM-DD.');
  }

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() + 1 !== month
    || parsed.getUTCDate() !== day
  ) {
    throw new Error('Tanggal aturan margin tidak valid.');
  }

  return year * 10_000 + month * 100 + day;
}

function ruleMatchesContext(rule: MarginRule, context: MarginRuleContext): boolean {
  switch (rule.ruleType) {
    case 'PRODUCT':
      return rule.referenceId === context.productId;
    case 'BRAND':
      return context.brandId !== undefined && rule.referenceId === context.brandId;
    case 'SUPPLIER':
      return context.supplierId !== undefined && rule.referenceId === context.supplierId;
    case 'CATEGORY':
      return context.categoryId !== undefined && rule.referenceId === context.categoryId;
    case 'DEFAULT':
      return true;
  }
}

function effectiveFromKey(rule: MarginRule): number {
  return rule.effectiveFrom === undefined ? 0 : dateKey(rule.effectiveFrom);
}

function isRuleEffective(rule: MarginRule, currentDateKey: number): boolean {
  const from = effectiveFromKey(rule);
  const until = rule.effectiveUntil === undefined
    ? Number.POSITIVE_INFINITY
    : dateKey(rule.effectiveUntil);

  if (from > until) {
    throw new Error('Rentang tanggal aturan margin tidak valid.');
  }

  return currentDateKey >= from && currentDateKey <= until;
}

function isNewerRule(candidate: MarginRule, current: MarginRule): boolean {
  const specificityDifference = RULE_SPECIFICITY[candidate.ruleType] - RULE_SPECIFICITY[current.ruleType];
  if (specificityDifference !== 0) {
    return specificityDifference > 0;
  }

  const effectiveDateDifference = effectiveFromKey(candidate) - effectiveFromKey(current);
  if (effectiveDateDifference !== 0) {
    return effectiveDateDifference > 0;
  }

  return (candidate.updatedAt ?? 0) > (current.updatedAt ?? 0);
}

/**
 * Memilih aturan PRODUCT > BRAND > SUPPLIER > CATEGORY > DEFAULT. Pada
 * tingkat yang sama, effectiveFrom terbaru menang, lalu updatedAt terbaru.
 * Batas effectiveFrom/effectiveUntil bersifat inklusif.
 */
export function resolveMarginRule(
  rules: readonly MarginRule[],
  context: MarginRuleContext,
): MarginRule | null {
  const currentDateKey = dateKey(context.atDate ?? new Date());
  let resolved: MarginRule | null = null;

  for (const rule of rules) {
    assertValidMargin(rule.marginPercent);
    if (!rule.isActive || !ruleMatchesContext(rule, context) || !isRuleEffective(rule, currentDateKey)) {
      continue;
    }
    if (resolved === null || isNewerRule(rule, resolved)) {
      resolved = rule;
    }
  }

  return resolved;
}
