import { describe, expect, it } from 'vitest';

import {
  TRIP_RATING_COMMENT_MAX_LENGTH,
  TRIP_RATING_MAX_STARS,
  TRIP_RATING_MIN_STARS,
  canRateTrip,
  validateTripRating,
} from './trip-rating';

describe('trip rating constants', () => {
  it('uses a 1 to 5 star scale', () => {
    expect(TRIP_RATING_MIN_STARS).toBe(1);
    expect(TRIP_RATING_MAX_STARS).toBe(5);
  });

  it('defines a positive comment length limit', () => {
    expect(TRIP_RATING_COMMENT_MAX_LENGTH).toBeGreaterThan(0);
  });
});

describe('canRateTrip', () => {
  it('allows rating only completed trips', () => {
    expect(canRateTrip('completed')).toBe(true);
  });

  it.each(['assigned', 'in_transit', 'cancelled', 'pending', ''])(
    'does not allow rating a trip in status %j',
    (status) => {
      expect(canRateTrip(status)).toBe(false);
    },
  );
});

describe('validateTripRating', () => {
  it.each([1, 2, 3, 4, 5])('accepts %i stars on a completed trip', (stars) => {
    const result = validateTripRating({ tripStatus: 'completed', stars });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.stars).toBe(stars);
      expect(result.value.comment).toBeNull();
    }
  });

  it.each([0, 6, -1, 100])('rejects %i stars as out of range', (stars) => {
    const result = validateTripRating({ tripStatus: 'completed', stars });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('stars_invalid');
    }
  });

  it.each([1.5, 3.2, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects non-integer stars %s',
    (stars) => {
      const result = validateTripRating({ tripStatus: 'completed', stars });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain('stars_invalid');
      }
    },
  );

  it.each([undefined, null, '4', {}, []])('rejects non-number stars %j', (stars) => {
    const result = validateTripRating({ tripStatus: 'completed', stars });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('stars_invalid');
    }
  });

  it('rejects ratings on trips that are not completed', () => {
    const result = validateTripRating({ tripStatus: 'in_transit', stars: 5 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('trip_not_completed');
    }
  });

  it('treats the comment as optional', () => {
    for (const comment of [undefined, null, '', '   ']) {
      const result = validateTripRating({ tripStatus: 'completed', stars: 4, comment });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.comment).toBeNull();
      }
    }
  });

  it('trims the comment', () => {
    const result = validateTripRating({
      tripStatus: 'completed',
      stars: 5,
      comment: '  Excelente servicio  ',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.comment).toBe('Excelente servicio');
    }
  });

  it('accepts a comment at exactly the maximum length', () => {
    const comment = 'a'.repeat(TRIP_RATING_COMMENT_MAX_LENGTH);
    const result = validateTripRating({ tripStatus: 'completed', stars: 3, comment });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.comment).toBe(comment);
    }
  });

  it('rejects a comment longer than the maximum length', () => {
    const comment = 'a'.repeat(TRIP_RATING_COMMENT_MAX_LENGTH + 1);
    const result = validateTripRating({ tripStatus: 'completed', stars: 3, comment });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('comment_too_long');
    }
  });

  it('reports every problem at once', () => {
    const result = validateTripRating({
      tripStatus: 'assigned',
      stars: 9,
      comment: 'a'.repeat(TRIP_RATING_COMMENT_MAX_LENGTH + 1),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining(['trip_not_completed', 'stars_invalid', 'comment_too_long']),
      );
    }
  });
});