import { describe, expect, it } from 'vitest';

import {
  calculateMarginPercent,
  calculateTripProfit,
  evaluateMargin,
  isBelowMinimumMargin,
} from './margin';

describe('calculateTripProfit', () => {
  it('returns revenue minus cost', () => {
    expect(calculateTripProfit(10000, 8000)).toBe(2000);
  });

  it('returns a negative profit when cost exceeds revenue', () => {
    expect(calculateTripProfit(8000, 10000)).toBe(-2000);
  });

  it('returns zero when revenue equals cost', () => {
    expect(calculateTripProfit(5000, 5000)).toBe(0);
  });

  it('rounds to centavos and avoids floating point drift', () => {
    expect(calculateTripProfit(0.3, 0.1)).toBe(0.2);
    expect(calculateTripProfit(100.555, 50)).toBe(50.56);
  });

  it('treats a zero cost as full profit', () => {
    expect(calculateTripProfit(1234.56, 0)).toBe(1234.56);
  });

  it('rejects negative amounts', () => {
    expect(() => calculateTripProfit(-1, 0)).toThrow();
    expect(() => calculateTripProfit(100, -1)).toThrow();
  });

  it('rejects non finite amounts', () => {
    expect(() => calculateTripProfit(Number.NaN, 0)).toThrow();
    expect(() => calculateTripProfit(100, Number.POSITIVE_INFINITY)).toThrow();
  });
});

describe('calculateMarginPercent', () => {
  it('returns profit over revenue as a percentage', () => {
    expect(calculateMarginPercent(10000, 8000)).toBe(20);
  });

  it('rounds the percentage to two decimals', () => {
    expect(calculateMarginPercent(30000, 20000)).toBe(33.33);
  });

  it('returns 100 when cost is zero', () => {
    expect(calculateMarginPercent(5000, 0)).toBe(100);
  });

  it('returns 0 when revenue equals cost', () => {
    expect(calculateMarginPercent(5000, 5000)).toBe(0);
  });

  it('returns a negative percentage when selling at a loss', () => {
    expect(calculateMarginPercent(8000, 10000)).toBe(-25);
  });

  it('returns 0 when revenue is zero to avoid dividing by zero', () => {
    expect(calculateMarginPercent(0, 0)).toBe(0);
    expect(calculateMarginPercent(0, 500)).toBe(0);
  });

  it('rejects negative amounts', () => {
    expect(() => calculateMarginPercent(-100, 50)).toThrow();
    expect(() => calculateMarginPercent(100, -50)).toThrow();
  });
});

describe('isBelowMinimumMargin', () => {
  it('is false when the margin equals the minimum', () => {
    expect(isBelowMinimumMargin(10, 10)).toBe(false);
  });

  it('is true when the margin is under the minimum', () => {
    expect(isBelowMinimumMargin(9.99, 10)).toBe(true);
  });

  it('is false when the margin is above the minimum', () => {
    expect(isBelowMinimumMargin(10.01, 10)).toBe(false);
  });

  it('is true for a negative margin with a zero minimum', () => {
    expect(isBelowMinimumMargin(-0.01, 0)).toBe(true);
  });

  it('is false for a zero margin with a zero minimum', () => {
    expect(isBelowMinimumMargin(0, 0)).toBe(false);
  });
});

describe('evaluateMargin', () => {
  it('does not require authorization when above the minimum', () => {
    expect(evaluateMargin({ revenue: 10000, cost: 8000, minimumPercent: 15 })).toEqual({
      profit: 2000,
      marginPercent: 20,
      belowMinimum: false,
      requiresAuthorization: false,
    });
  });

  it('does not require authorization when exactly at the minimum', () => {
    const result = evaluateMargin({ revenue: 10000, cost: 8500, minimumPercent: 15 });
    expect(result.marginPercent).toBe(15);
    expect(result.belowMinimum).toBe(false);
    expect(result.requiresAuthorization).toBe(false);
  });

  it('requires authorization when below the minimum', () => {
    const result = evaluateMargin({ revenue: 10000, cost: 9000, minimumPercent: 15 });
    expect(result.profit).toBe(1000);
    expect(result.marginPercent).toBe(10);
    expect(result.belowMinimum).toBe(true);
    expect(result.requiresAuthorization).toBe(true);
  });

  it('requires authorization when selling at a loss', () => {
    const result = evaluateMargin({ revenue: 8000, cost: 10000, minimumPercent: 5 });
    expect(result.profit).toBe(-2000);
    expect(result.requiresAuthorization).toBe(true);
  });

  it('handles a zero cost as 100% margin without authorization', () => {
    const result = evaluateMargin({ revenue: 1000, cost: 0, minimumPercent: 20 });
    expect(result.marginPercent).toBe(100);
    expect(result.requiresAuthorization).toBe(false);
  });

  it('requires authorization when revenue is zero and the minimum is positive', () => {
    const result = evaluateMargin({ revenue: 0, cost: 0, minimumPercent: 10 });
    expect(result.requiresAuthorization).toBe(true);
  });

  it('never requires authorization with a zero minimum and non negative profit', () => {
    const result = evaluateMargin({ revenue: 5000, cost: 5000, minimumPercent: 0 });
    expect(result.requiresAuthorization).toBe(false);
  });

  it('rejects negative amounts', () => {
    expect(() => evaluateMargin({ revenue: -1, cost: 0, minimumPercent: 10 })).toThrow();
    expect(() => evaluateMargin({ revenue: 100, cost: -1, minimumPercent: 10 })).toThrow();
  });

  it('rounds profit to centavos before comparing', () => {
    const result = evaluateMargin({ revenue: 100.555, cost: 90.004, minimumPercent: 10 });
    expect(result.profit).toBe(10.55);
  });
});