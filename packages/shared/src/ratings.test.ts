import { describe, expect, it } from 'vitest';

import { notificationContent } from './copy/notifications';
import { ratingsCopy } from './copy/ratings';
import { TRIP_STATUSES } from './enums';
import {
  carrierHoldErrorText,
  holdCarrierSchema,
  holdPolicyErrorText,
  holdPolicySchema,
  isRateableTrip,
  MAX_RATING_COMMENT,
  parseCompanyRating,
  parseRatingOptions,
  parseRatingPerson,
  parseRatingSummary,
  rateTripSchema,
  ratingErrorText,
  ratingQuestions,
  releaseCarrierSchema,
} from './ratings';

const ID = '3f2a1b9c-0000-4000-8000-000000000001';
const OTHER = '3f2a1b9c-0000-4000-8000-000000000002';
const row = {
  subject: 'coordinator' as const,
  subject_id: ID,
  subject_name: 'Laura Peña',
  can_rate: true,
  stars: null,
  comment: null,
  rated_at: null,
};

describe('ratings of a trip (N7)', () => {
  it('opens only once the trip was delivered', () => {
    expect(TRIP_STATUSES.filter(isRateableTrip)).toEqual(['delivered', 'closed']);
  });

  it('asks one question per kind, with its candidates, in a fixed order', () => {
    const questions = ratingQuestions(
      parseRatingOptions([
        { ...row, subject: 'operator' },
        row,
        { ...row, subject_id: OTHER, subject_name: 'Iván Soto' },
      ]),
    );
    expect(questions.map((q) => [q.subject, q.options.length])).toEqual([
      ['coordinator', 2],
      ['operator', 1],
    ]);
  });

  it('keeps a given rating and drops what the viewer can neither rate nor read', () => {
    const [given] = parseRatingOptions([
      { ...row, can_rate: false, stars: 4, comment: null, rated_at: '2027-01-09T10:00:00Z' },
    ]);
    expect(given?.given).toEqual({ stars: 4, comment: null, at: '2027-01-09T10:00:00Z' });
    expect(ratingQuestions(given ? [given] : [])).toHaveLength(1);
    expect(ratingQuestions(parseRatingOptions([{ ...row, can_rate: false }]))).toEqual([]);
  });

  it('reads a summary, and nothing without ratings', () => {
    expect(parseRatingSummary(4.5, 12)).toEqual({ average: 4.5, count: 12 });
    expect(parseRatingSummary('3.0', 1)).toEqual({ average: 3, count: 1 });
    for (const [avg, n] of [
      [null, 0],
      [undefined, undefined],
      [4, 0],
      [9, 2],
      ['x', 2],
    ] as const) {
      expect(parseRatingSummary(avg, n)).toBeNull();
    }
  });

  it('takes 1 to 5 whole stars and an optional comment', () => {
    const input = { tripId: ID, subject: 'carrier', subjectId: OTHER, stars: '5' };
    expect(rateTripSchema.parse({ ...input, comment: '  ' }).comment).toBeUndefined();
    expect(rateTripSchema.parse(input).stars).toBe(5);
    for (const stars of [undefined, '', '0', '6', '4.5', 'x']) {
      const parsed = rateTripSchema.safeParse({ ...input, stars });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toBe(ratingsCopy.errors.chooseStars);
    }
    expect(
      rateTripSchema.safeParse({ ...input, comment: 'a'.repeat(MAX_RATING_COMMENT + 1) }).success,
    ).toBe(false);
    expect(
      rateTripSchema.safeParse({ ...input, subjectId: undefined }).error?.issues[0]?.message,
    ).toBe(ratingsCopy.errors.choosePerson);
  });

  it('shares a rating with the carrier only when the form said so', () => {
    const input = { tripId: ID, subject: 'carrier', subjectId: OTHER, stars: '5' };
    expect(rateTripSchema.parse({ ...input, sharedWithCarrier: 'true' }).sharedWithCarrier).toBe(
      true,
    );
    expect(rateTripSchema.parse(input).sharedWithCarrier).toBe(false);
    expect(rateTripSchema.parse({ ...input, sharedWithCarrier: 'on' }).sharedWithCarrier).toBe(
      false,
    );
  });

  it('counts the ratings of the company that are not shown', () => {
    expect(parseCompanyRating([{ average: 3.5, ratings: 4, shared: 3 }])).toEqual({
      summary: { average: 3.5, count: 4 },
      shared: 3,
      notShown: 1,
    });
    const none = { summary: null, shared: 0, notShown: 0 };
    expect(parseCompanyRating([{ average: null, ratings: 0, shared: 0 }])).toEqual(none);
    expect(parseCompanyRating([])).toEqual(none);
  });

  it('needs a reason to stop publishing, not to resume', () => {
    expect(holdCarrierSchema.safeParse({ companyId: ID, reason: ' no ' }).success).toBe(false);
    expect(holdCarrierSchema.safeParse({ companyId: ID }).success).toBe(false);
    expect(holdCarrierSchema.parse({ companyId: ID, reason: ' Llega tarde ' }).reason).toBe(
      'Llega tarde',
    );
    expect(releaseCarrierSchema.parse({ companyId: ID, reason: '' }).reason).toBeUndefined();
  });

  it('takes the minimum average with one decimal and a whole number of ratings (Z1)', () => {
    const read = (minAverage: string, minRatings: string) =>
      holdPolicySchema.safeParse({ minAverage, minRatings });
    expect(read('3', '5').data).toEqual({ minAverage: 3, minRatings: 5 });
    expect(read(' 3.5 ', ' 12 ').data).toEqual({ minAverage: 3.5, minRatings: 12 });
    expect(read('2,5', '100').data).toEqual({ minAverage: 2.5, minRatings: 100 });
    expect(read('5.0', '1').data).toEqual({ minAverage: 5, minRatings: 1 });
    const e = ratingsCopy.hold.policy.errors;
    for (const bad of ['', '0', '0.9', '5.1', '6', '3.55', 'tres', '3.', '-3']) {
      expect(read(bad, '5').error?.issues.map((issue) => issue.message)).toEqual([e.average]);
    }
    for (const bad of ['', '0', '101', '2.5', 'cinco', '-1', '05']) {
      expect(read('3', bad).error?.issues.map((issue) => issue.message)).toEqual([e.ratings]);
    }
    expect(holdPolicyErrorText({ code: '42501' })).toBe(e.notAllowed);
    expect(holdPolicyErrorText({ code: '22023' })).toBe(e.generic);
  });

  it('tells Logística which carrier its ratings stopped, with the numbers (Z1)', () => {
    const { body } = notificationContent('carrier_held_by_rating', {
      companyName: 'Fletes del Norte',
      average: 2.7,
      ratings: 6,
    });
    expect(body).toContain('Fletes del Norte bajó del promedio mínimo: 2.7 estrellas en 6 evaluac');
    const empty = notificationContent('carrier_held_by_rating', {}).body;
    expect(empty).toContain('Un transportista bajó del promedio mínimo.');
    expect(empty).not.toMatch(/null|undefined|NaN/);
  });

  it('words the errors without the text of the database', () => {
    const e = ratingsCopy.errors;
    expect(ratingErrorText({ code: '23505', details: 'rating_already_given' })).toBe(
      e.alreadyRated,
    );
    expect(ratingErrorText({ details: 'rating_trip_not_finished' })).toBe(e.notFinished);
    expect(ratingErrorText({ code: '42501' })).toBe(e.notAllowed);
    expect(ratingErrorText(null)).toBe(e.generic);
    const h = ratingsCopy.hold.errors;
    expect(carrierHoldErrorText({ details: 'carrier_already_held' })).toBe(h.alreadyHeld);
    expect(carrierHoldErrorText({ details: 'carrier_not_held' })).toBe(h.notHeld);
    expect(carrierHoldErrorText({ code: '42501' })).toBe(h.notAllowed);
    expect(carrierHoldErrorText({ code: 'XX000' })).toBe(h.generic);
  });

  it('reads the person of the URL only when it is an id', () => {
    expect(parseRatingPerson(ID)).toBe(ID);
    expect(parseRatingPerson([OTHER, ID])).toBe(OTHER);
    expect(parseRatingPerson("x' or 1=1")).toBeNull();
    expect(parseRatingPerson(undefined)).toBeNull();
  });

  it('counts in Spanish', () => {
    expect(ratingsCopy.count(1)).toBe('1 evaluación');
    expect(ratingsCopy.summaryLabel(4, 2)).toBe('4.0 de 5 estrellas, 2 evaluaciones');
  });
});
