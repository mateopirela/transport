import { logisticsTripsCopy } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { cancelLogisticsTripErrorMessage, postTripMessageErrorMessage } from './trip-errors';

const e = logisticsTripsCopy.errors;
const chat = logisticsTripsCopy.chat.errors;

describe('cancelLogisticsTripErrorMessage', () => {
  it('words each known error of the RPC', () => {
    expect(cancelLogisticsTripErrorMessage({ code: '42501', message: 'trip not found' })).toBe(
      e.tripNotFound,
    );
    expect(
      cancelLogisticsTripErrorMessage({ code: '42501', message: 'not allowed to cancel a trip' }),
    ).toBe(e.notAllowed);
    expect(
      cancelLogisticsTripErrorMessage({
        code: '55000',
        message: 'cannot cancel a trip in status in_transit',
      }),
    ).toBe(e.notCancellable);
    expect(
      cancelLogisticsTripErrorMessage({
        code: '22023',
        message: 'a cancellation reason is required',
      }),
    ).toBe(e.reasonRequired);
  });

  it('never shows database text', () => {
    expect(
      cancelLogisticsTripErrorMessage({ code: 'XX000', message: 'relation "trips" boom' }),
    ).toBe(e.generic);
    expect(cancelLogisticsTripErrorMessage(null)).toBe(e.generic);
  });
});

describe('postTripMessageErrorMessage', () => {
  it('words each known error of the RPC', () => {
    expect(postTripMessageErrorMessage({ code: '42501', message: 'trip not found' })).toBe(
      chat.tripNotFound,
    );
    expect(
      postTripMessageErrorMessage({
        code: '42501',
        message: 'not allowed to write in a trip chat',
      }),
    ).toBe(chat.notAllowed);
    expect(
      postTripMessageErrorMessage({
        code: '55000',
        message: 'the trip has no open incident',
        details: 'no_open_incident',
      }),
    ).toBe(chat.noOpenIncident);
    expect(postTripMessageErrorMessage({ code: '22023', message: 'the message is too long' })).toBe(
      chat.tooLong,
    );
  });

  it('falls back to the generic message', () => {
    expect(postTripMessageErrorMessage({ code: '22023', message: 'a message needs text' })).toBe(
      chat.empty,
    );
    expect(postTripMessageErrorMessage({ code: 'PT429', message: 'rate limit exceeded' })).toBe(
      chat.generic,
    );
    expect(postTripMessageErrorMessage(null)).toBe(chat.generic);
  });
});
