import { describe, expect, it } from 'vitest';

import { PHONE_CODE_KEPT_MS, sentPhoneCode } from './phone-code';

const PHONE = '+528110000099';
const now = Date.parse('2026-12-11T12:00:00Z');
const sentAt = '2026-12-11T11:59:30Z';

describe('sentPhoneCode (D15-E4)', () => {
  it('reads when the last code went to this phone', () => {
    const user = { new_phone: '528110000099', phone_change_sent_at: sentAt };
    expect(sentPhoneCode(user, PHONE, now)).toBe(Date.parse(sentAt));
  });

  it('forgets a code sent to another phone, an old one and none', () => {
    expect(
      sentPhoneCode({ new_phone: '528110000014', phone_change_sent_at: sentAt }, PHONE, now),
    ).toBeNull();
    const old = { new_phone: '528110000099', phone_change_sent_at: sentAt };
    expect(sentPhoneCode(old, PHONE, Date.parse(sentAt) + PHONE_CODE_KEPT_MS)).toBeNull();
    for (const user of [
      null,
      undefined,
      {},
      { new_phone: '528110000099' },
      { new_phone: '528110000099', phone_change_sent_at: 'ayer' },
    ]) {
      expect(sentPhoneCode(user, PHONE, now)).toBeNull();
    }
    expect(sentPhoneCode(old, null, now)).toBeNull();
  });
});
