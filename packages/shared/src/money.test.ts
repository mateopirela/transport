import { describe, expect, it } from 'vitest';

import { centsToPesosInput, parsePesosToCents, splitQuoteAmount, toCents } from './money';

describe('parsePesosToCents', () => {
  it.each([
    ['12500', 1_250_000],
    ['12500.5', 1_250_050],
    ['12500.05', 1_250_005],
    ['$12,500.50', 1_250_050],
    ['$ 1,234,567', 123_456_700],
    ['  0.1 ', 10],
    ['0', 0],
    // Classic float traps stay exact.
    ['0.29', 29],
    ['1.15', 115],
  ])('parses %s as %i cents', (input, cents) => {
    expect(parsePesosToCents(input)).toBe(cents);
  });

  it.each(['', 'abc', '-100', '12.345', '1,23', '12,5000', '1.', '.5', '$', '1e5'])(
    'rejects %j',
    (input) => {
      expect(parsePesosToCents(input)).toBeNull();
    },
  );

  it('rejects amounts beyond safe integers', () => {
    expect(parsePesosToCents('99999999999999999')).toBeNull();
  });
});

describe('toCents', () => {
  it('accepts integers as number, bigint or numeric string', () => {
    expect(toCents(1500)).toBe(1500);
    expect(toCents(-1500)).toBe(-1500);
    expect(toCents(1500n)).toBe(1500);
    expect(toCents('1500')).toBe(1500);
  });

  it('rejects fractional, non-numeric and unsafe values', () => {
    expect(() => toCents(15.5)).toThrow(TypeError);
    expect(() => toCents('15.5')).toThrow(TypeError);
    expect(() => toCents(Number.NaN)).toThrow(TypeError);
    expect(() => toCents(2n ** 60n)).toThrow(RangeError);
    expect(() => toCents(-(2n ** 60n))).toThrow(RangeError);
    expect(() => toCents('9007199254740993')).toThrow(TypeError);
  });
});

describe('centsToPesosInput', () => {
  it('writes cents as the text of a price field, without floats', () => {
    expect(centsToPesosInput(99900)).toBe('999.00');
    expect(centsToPesosInput(5)).toBe('0.05');
    expect(centsToPesosInput('1234567')).toBe('12345.67');
    expect(parsePesosToCents(centsToPesosInput(1999))).toBe(1999);
  });
});

describe('splitQuoteAmount', () => {
  it('splits a base amount into base, VAT and total, without tolls', () => {
    const result = splitQuoteAmount({ baseCents: 1_000_000 });
    expect(result.baseCents).toBe(1_000_000);
    expect(result.tollsCents).toBe(0);
    expect(result.vatCents).toBe(160_000);
    expect(result.totalCents).toBe(1_160_000);
  });

  it('shows tolls as a separate line and charges VAT on the base only', () => {
    const result = splitQuoteAmount({
      baseCents: 1_000_000,
      tollsCents: 250_000,
      includeTolls: true,
    });
    expect(result.baseCents).toBe(1_000_000);
    expect(result.tollsCents).toBe(250_000);
    expect(result.vatCents).toBe(160_000);
    expect(result.totalCents).toBe(1_410_000);
  });

  it('does not count tolls twice when they are not included', () => {
    const result = splitQuoteAmount({
      baseCents: 1_000_000,
      tollsCents: 250_000,
      includeTolls: false,
    });
    expect(result.tollsCents).toBe(0);
    expect(result.totalCents).toBe(1_160_000);
  });

  it('always satisfies total = base + VAT + tolls', () => {
    const result = splitQuoteAmount({
      baseCents: 123_457,
      tollsCents: 8_999,
      includeTolls: true,
    });
    expect(result.totalCents).toBe(result.baseCents + result.vatCents + result.tollsCents);
  });

  it('rounds VAT to whole cents', () => {
    // 16% of 0.03 pesos = 0.0048 pesos -> 0 cents; 16% of 0.05 = 0.008 -> 1 cent.
    expect(splitQuoteAmount({ baseCents: 3 }).vatCents).toBe(0);
    expect(splitQuoteAmount({ baseCents: 5 }).vatCents).toBe(1);
    expect(Number.isInteger(splitQuoteAmount({ baseCents: 99_999 }).vatCents)).toBe(true);
  });

  it('supports a custom VAT rate, including zero', () => {
    expect(splitQuoteAmount({ baseCents: 1_000_000, vatRate: 0 }).vatCents).toBe(0);
    expect(splitQuoteAmount({ baseCents: 1_000_000, vatRate: 0.08 }).vatCents).toBe(80_000);
  });

  it('handles a zero base', () => {
    const result = splitQuoteAmount({ baseCents: 0 });
    expect(result).toMatchObject({ baseCents: 0, vatCents: 0, tollsCents: 0, totalCents: 0 });
  });

  it('rejects negative or fractional amounts', () => {
    expect(() => splitQuoteAmount({ baseCents: -1 })).toThrow();
    expect(() => splitQuoteAmount({ baseCents: 10.5 })).toThrow();
    expect(() =>
      splitQuoteAmount({ baseCents: 100, tollsCents: -5, includeTolls: true }),
    ).toThrow();
  });
});
