import { describe, expect, it } from 'vitest';
import { asEan13, checkDigit, ean13Bars, ean13Modules } from './ean13';

/** Owner, 2026-11-29 — barcode labels. Worked against published EAN-13 examples, not against this code. */
describe('EAN-13', () => {
  it('check digits of known codes: 4006381333931, 5901234123457, 8901234567890', () => {
    expect(checkDigit('400638133393')).toBe(1);
    expect(checkDigit('590123412345')).toBe(7);
    expect(checkDigit('890123456789')).toBe(0);
  });

  it('accepts a valid code and a 12-digit UPC-A; refuses a wrong check digit, letters and short codes', () => {
    expect(asEan13('4006381333931')).toBe('4006381333931');
    expect(asEan13('036000291452')).toBe('0036000291452');
    expect(asEan13('4006381333932')).toBeNull();
    expect(asEan13('SKU-ABC-12')).toBeNull();
    expect(asEan13('12345')).toBeNull();
    expect(asEan13(null)).toBeNull();
  });

  it('95 modules: start 101, centre 01010, end 101', () => {
    const m = ean13Modules('5901234123457');
    expect(m).toHaveLength(95);
    expect(m.slice(0, 3)).toBe('101');
    expect(m.slice(45, 50)).toBe('01010');
    expect(m.slice(92)).toBe('101');
  });

  it('5901234123457 encodes as the GS1 example: first digit 5 is LGGLLG; 9 in L is 0001011', () => {
    const m = ean13Modules('5901234123457');
    // Left half after the start guard: 9(L) 0(G) 1(G) 2(L) 3(L) 4(G)
    expect(m.slice(3, 45)).toBe('0001011' + '0100111' + '0110011' + '0010011' + '0111101' + '0011101');
    // Right half: 1 2 3 4 5 7 in R code
    expect(m.slice(50, 92)).toBe('1100110' + '1101100' + '1000010' + '1011100' + '1001110' + '1000100');
  });

  it('bars are the runs of 1s, and add up to the black modules', () => {
    const code = '8901234567890';
    const bars = ean13Bars(code);
    expect(bars.reduce((n, [, w]) => n + w, 0)).toBe([...ean13Modules(code)].filter((c) => c === '1').length);
    expect(bars[0]).toEqual([0, 1]);
  });
});
