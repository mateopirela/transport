import { describe, expect, it } from 'vitest';

import { phoneVerificationCopy } from './copy/identity';
import { USER_ROLES } from './enums';
import {
  isPhoneNotConfirmedError,
  parseAccountPhoneStatus,
  phoneVerificationError,
  phoneVerificationStep,
} from './phone-verification';
import { phoneCaptureSchema, phoneCodeSchema } from './schemas/identity';

const PHONE = '+528110000002';

describe('parseAccountPhoneStatus', () => {
  it('reads the row of account_phone_status', () => {
    const row = { required: true, verified: false, phone: PHONE };
    expect(parseAccountPhoneStatus([row])).toEqual(row);
    expect(parseAccountPhoneStatus(row)).toEqual(row);
    expect(parseAccountPhoneStatus([{ ...row, phone: null }])?.phone).toBeNull();
    expect(parseAccountPhoneStatus([{ ...row, phone: '' }])?.phone).toBeNull();
  });

  it('is null for anything else', () => {
    for (const data of [null, undefined, [], 'x', [{ verified: true }], [{ required: 'true' }]]) {
      expect(parseAccountPhoneStatus(data)).toBeNull();
    }
  });
});

describe('phoneVerificationStep', () => {
  it('asks for nothing while the setting is off', () => {
    for (const role of USER_ROLES) {
      for (const phone of [PHONE, null]) {
        expect(phoneVerificationStep({ required: false, verified: false, phone }, role)).toBe(
          'none',
        );
      }
    }
  });

  it("asks every account but the platform's staff to confirm its phone", () => {
    for (const role of USER_ROLES) {
      expect(phoneVerificationStep({ required: true, verified: false, phone: PHONE }, role)).toBe(
        role === 'admin' || role === 'logistics' ? 'none' : 'confirm',
      );
    }
    expect(phoneVerificationStep({ required: true, verified: true, phone: PHONE }, 'shipper')).toBe(
      'none',
    );
  });

  it('asks for the phone when the account has none', () => {
    expect(phoneVerificationStep({ required: true, verified: false, phone: null }, 'manager')).toBe(
      'capture',
    );
    expect(phoneVerificationStep({ required: true, verified: false, phone: 'x' }, null)).toBe(
      'capture',
    );
  });
});

describe('phoneVerificationError', () => {
  it.each([
    [{ code: 'otp_expired', status: 403 }, 'code_rejected'],
    [{ code: 'phone_exists', status: 422 }, 'phone_taken'],
    [{ code: 'over_sms_send_rate_limit', status: 429 }, 'rate_limited'],
    [{ status: 429 }, 'rate_limited'],
    [{ code: 'sms_send_failed', status: 422 }, 'not_sent'],
    [{ code: 'phone_provider_disabled', status: 422 }, 'not_sent'],
    [{ code: 'toString', status: 500 }, 'generic'],
    [null, 'generic'],
  ] as const)('%j is %s', (error, key) => {
    expect(phoneVerificationError(error)).toBe(key);
    expect(phoneVerificationCopy.errors[key]).not.toBe('');
  });
});

describe('isPhoneNotConfirmedError', () => {
  it('recognizes the answer of accept_coordinator_invitation', () => {
    expect(isPhoneNotConfirmedError({ code: '42501', message: 'phone not confirmed' })).toBe(true);
    expect(isPhoneNotConfirmedError({ code: '42501', message: 'email not confirmed' })).toBe(false);
    expect(isPhoneNotConfirmedError(null)).toBe(false);
  });
});

describe('the forms', () => {
  it('takes a code of six digits, with spaces or dashes', () => {
    expect(phoneCodeSchema.parse({ code: ' 123 456 ' })).toEqual({ code: '123456' });
    for (const code of ['12345', '1234567', 'abcdef', '', undefined]) {
      const result = phoneCodeSchema.safeParse({ code });
      expect(result.error?.issues[0]?.message).toBe(phoneVerificationCopy.codeInvalid);
    }
  });

  it('captures the phone in E.164', () => {
    expect(phoneCaptureSchema.parse({ phone: '81 1000 0002' })).toEqual({ phone: PHONE });
    expect(phoneCaptureSchema.safeParse({ phone: '123' }).success).toBe(false);
  });

  it('writes an SMS with the code first and no links', () => {
    expect(phoneVerificationCopy.sms('123456')).toMatch(/^123456 /u);
    expect(phoneVerificationCopy.sms('123456')).not.toMatch(/https?:|www\./u);
    expect(phoneVerificationCopy.sms('123456').length).toBeLessThanOrEqual(160);
  });
});
