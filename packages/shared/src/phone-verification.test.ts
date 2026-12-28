import { describe, expect, it, vi } from 'vitest';

import { phoneVerificationCopy } from './copy/identity';
import { USER_ROLES } from './enums';
import {
  explainPhoneVerificationError,
  isPhoneNotConfirmedError,
  isPhoneAlreadyVerified,
  parseAccountPhoneStatus,
  pendingPhoneLogin,
  phoneLoginProblem,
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
        role === 'admin' || role === 'logistics' || role === 'logistics_employee'
          ? 'none'
          : 'confirm',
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

describe('the phone an operator without an email signs in with (X7)', () => {
  const OLD = '528110000013@tel.transport.invalid';
  const NEW_PHONE = '+528110000099';
  const token = (claims: object) => `h.${btoa(JSON.stringify(claims))}.s`;

  it('is another one only for a synthetic email and a verified phone', () => {
    const target = '528110000099@tel.transport.invalid';
    expect(pendingPhoneLogin(OLD, NEW_PHONE)).toBe(target);
    // The old mobile prefix is the same number, as the sign-in field reads it.
    expect(pendingPhoneLogin(OLD, '+5218110000099')).toBe(target);
    expect(pendingPhoneLogin(OLD.toUpperCase(), '+528110000013')).toBeNull();
    expect(pendingPhoneLogin('ana@example.com', NEW_PHONE)).toBeNull();
    expect(pendingPhoneLogin(OLD, null)).toBeNull();
    expect(pendingPhoneLogin(null, NEW_PHONE)).toBeNull();
  });

  it('says with a Cognito token whether it changed', () => {
    const claims = { app_email: OLD, app_phone: NEW_PHONE };
    expect(phoneLoginProblem(token(claims))).toBe('phone_login_pending');
    expect(phoneLoginProblem(token({ ...claims, app_phone_login: 'taken' }))).toBe(
      'phone_login_taken',
    );
    expect(phoneLoginProblem(token({ ...claims, app_phone: '+528110000013' }))).toBeNull();
    expect(phoneLoginProblem(token({ ...claims, app_email: 'ana@example.com' }))).toBeNull();
    expect(phoneLoginProblem('broken')).toBeNull();
    expect(phoneVerificationError({ code: 'phone_login_taken' })).toBe('login_phone_taken');
    expect(phoneVerificationError({ code: 'phone_login_pending' })).toBe('login_phone_pending');
  });

  it('asks Cognito whether the phone is already verified', async () => {
    const asked = (attributes: Record<string, string>) =>
      isPhoneAlreadyVerified(
        { getUser: async () => ({ mfa: [], attributes }) },
        'token',
        NEW_PHONE,
      );
    expect(await asked({ phone_number: NEW_PHONE, phone_number_verified: 'true' })).toBe(true);
    expect(await asked({ phone_number: NEW_PHONE, phone_number_verified: 'false' })).toBe(false);
    expect(await asked({ phone_number: PHONE, phone_number_verified: 'true' })).toBe(false);
    expect(await asked({})).toBe(false);
    const down = { getUser: async () => Promise.reject(new Error('offline')) };
    expect(await isPhoneAlreadyVerified(down, 'token', NEW_PHONE)).toBe(false);
  });

  it('asks why only when Supabase Auth did not say', async () => {
    const refused = { code: 'unexpected_failure', status: 500 };
    const asked = vi.fn(async () => ({ data: true as boolean | null }));
    expect(await explainPhoneVerificationError(refused, asked)).toEqual({
      code: 'phone_login_taken',
    });
    const wrong = { code: 'otp_expired', status: 403 };
    expect(await explainPhoneVerificationError(wrong, asked)).toBe(wrong);
    expect(asked).toHaveBeenCalledTimes(1);
    for (const answer of [async () => ({ data: false }), async () => Promise.reject(new Error())]) {
      expect(await explainPhoneVerificationError(refused, answer)).toBe(refused);
    }
  });
});
