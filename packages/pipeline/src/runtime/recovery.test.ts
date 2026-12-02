import { describe, expect, it } from 'vitest';

import { MAX_RETRIES, recoveryAction } from './recovery';

describe('recoveryAction', () => {
  it('starts a stuck pending request again until the retries run out', () => {
    expect(recoveryAction('pending', 0)).toBe('retry');
    expect(recoveryAction('pending', MAX_RETRIES)).toBe('cancelled');
  });

  it('rejects a request whose run was lost mid-way', () => {
    for (const status of ['planning', 'planned', 'coding', 'reviewing', 'fixing'] as const) {
      expect(recoveryAction(status, 0)).toBe('rejected');
    }
  });

  it('cancels where the state machine does not allow rejected', () => {
    expect(recoveryAction('coded', 0)).toBe('cancelled');
    expect(recoveryAction('approved', 0)).toBe('cancelled');
  });

  it('leaves finished requests alone', () => {
    for (const status of ['notified', 'merged', 'rejected', 'cancelled'] as const) {
      expect(recoveryAction(status, 0)).toBe('none');
    }
  });
});
