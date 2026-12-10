import { describe, expect, it } from 'vitest';
import { checkCash, checkOpening, countTotal, isValidPin } from './shift';

describe('shift', () => {
  it('totals counted notes and coins', () => {
    expect(countTotal({ '100000': 1, '50000': 1, '500': 3 })).toBe(151_500);
    expect(countTotal({})).toBe(0);
    expect(() => countTotal({ '1000': -1 })).toThrow();
  });

  it('flags differences: reason for any, admin PIN above Rp20.000', () => {
    expect(checkCash(150_000, 150_000)).toEqual({ difference: 0, kind: 'pas', needsReason: false, needsAdminPin: false });
    expect(checkCash(146_000, 150_000)).toMatchObject({ difference: -4_000, kind: 'kurang', needsReason: true, needsAdminPin: false });
    expect(checkCash(170_000, 150_000)).toMatchObject({ kind: 'lebih', needsAdminPin: false });
    expect(checkCash(170_001, 150_000).needsAdminPin).toBe(true);
    expect(checkCash(125_000, 150_000).needsAdminPin).toBe(true);
  });

  it('checks the opening count against the previous drawer', () => {
    expect(checkOpening(200_000, null).needsReason).toBe(false);
    expect(checkOpening(200_000, 200_000).needsReason).toBe(false);
    expect(checkOpening(150_000, 200_000)).toMatchObject({ difference: -50_000, needsReason: true, needsAdminPin: false });
  });

  it('accepts 4 to 6 digit PINs only', () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('12a4')).toBe(false);
  });
});
