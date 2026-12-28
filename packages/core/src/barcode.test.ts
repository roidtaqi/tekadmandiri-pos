import { describe, expect, it } from 'vitest';
import { barcodeCandidates } from './barcode';

describe('barcodeCandidates', () => {
  it('mencoba barcode biasa apa adanya', () => {
    expect(barcodeCandidates(' 8992222050418 ')).toEqual(['8992222050418']);
    expect(barcodeCandidates('A5677A')).toEqual(['A5677A']);
    expect(barcodeCandidates('  ')).toEqual([]);
  });
  it('mencoba dengan dan tanpa 0 di depan', () => {
    expect(barcodeCandidates('0089686010947')).toEqual(['0089686010947', '089686010947']);
    expect(barcodeCandidates('089686010947')).toEqual(['089686010947', '0089686010947']);
    expect(barcodeCandidates('08992222050418')).toEqual(['08992222050418', '8992222050418']);
  });
});
