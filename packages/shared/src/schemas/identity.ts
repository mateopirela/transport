import { z } from 'zod';

import { phoneVerificationCopy } from '../copy/identity';
import { PHONE_CODE_LENGTH } from '../phone-verification';
import { formError, mxPhoneField } from './common';

/** The code of the SMS (D15-E4): six digits; spaces and dashes are dropped. */
export const phoneCodeField = z
  .string({ error: phoneVerificationCopy.codeInvalid })
  .transform((value) => value.replace(/[\s-]/gu, ''))
  .pipe(
    z.string().regex(new RegExp(`^\\d{${PHONE_CODE_LENGTH}}$`, 'u'), {
      error: phoneVerificationCopy.codeInvalid,
    }),
  );

/** Confirming the phone: only the code; the phone comes from account_phone_status. */
export const phoneCodeSchema = z.object({ code: phoneCodeField }, formError);
export type PhoneCodeValues = z.output<typeof phoneCodeSchema>;

/** Capturing or changing the phone the code goes to, in E.164. */
export const phoneCaptureSchema = z.object({ phone: mxPhoneField }, formError);
export type PhoneCaptureValues = z.output<typeof phoneCaptureSchema>;
