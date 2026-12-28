// An employee of a client changes the email they sign in with (Y2, Y2-D1 to
// Y2-D4). Supabase Auth keeps both addresses and changes nothing until both
// confirm; this is the pure part: who may ask, what they typed and the request
// the screen shows.
//
// Auth refuses an address that has an account and says so. The screen must
// not, so what it shows never comes from Auth's answer (nor from `new_email`,
// which only a free address gets): it is the request as the person typed it,
// kept in their own user metadata.
import { z } from 'zod';

import type { ClientAccess } from './client-permissions';
import { emailChangeCopy } from './copy/email-change';
import { isPhoneAuthEmail } from './phone';
import { RESEND_COOLDOWN_SECONDS, resendWaitSeconds } from './resend-cooldown';
import { EMAIL_CODE_VALID_MINUTES, emailCodeField } from './schemas/access';
import { emailField, enumField, formError } from './schemas/common';
import { validationMessages } from './copy/validation';

/** The key of the user metadata with the last request. */
export const EMAIL_CHANGE_KEY = 'email_change_request';

/** Only an active employee of a client: not its main administrator, nor any other role (Y2-D1). */
export function mayChangeOwnEmail(client: ClientAccess | null | undefined): boolean {
  return client?.active === true && !client.principal;
}

/** The new address; the synthetic one of a phone account is not an email. */
export const emailChangeSchema = z.object(
  {
    email: emailField.refine((email) => !isPhoneAuthEmail(email), {
      error: validationMessages.email,
    }),
  },
  formError,
);

/** Which of the two addresses a code went to. */
export const EMAIL_CHANGE_SIDES = ['current', 'new'] as const;
export type EmailChangeSide = (typeof EMAIL_CHANGE_SIDES)[number];

export const emailChangeCodeSchema = z.object(
  { side: enumField(EMAIL_CHANGE_SIDES), code: emailCodeField },
  formError,
);

export interface EmailChangeRequest {
  email: string;
  /** Epoch milliseconds. */
  at: number;
}

const storedRequest = z.object({ email: emailField, at: z.number().int().positive() });

/** What is saved in the metadata when the person asks. */
export function emailChangeMetadata(email: string, now: number) {
  return { [EMAIL_CHANGE_KEY]: { email, at: now } satisfies EmailChangeRequest };
}

/** The last request kept in the metadata, whatever became of it. */
function lastRequest(metadata: unknown): EmailChangeRequest | null {
  if (typeof metadata !== 'object' || metadata === null) return null;
  const parsed = storedRequest.safeParse((metadata as Record<string, unknown>)[EMAIL_CHANGE_KEY]);
  return parsed.success ? parsed.data : null;
}

/**
 * The change still waiting to be confirmed, or null: there is none, it is
 * done (the address is already the account's) or its messages expired.
 */
export function pendingEmailChange(
  metadata: unknown,
  currentEmail: string | null | undefined,
  now: number,
): EmailChangeRequest | null {
  const last = lastRequest(metadata);
  if (!last || last.email === currentEmail?.toLowerCase()) return null;
  return now - last.at < EMAIL_CODE_VALID_MINUTES * 60_000 ? last : null;
}

/**
 * Why a request cannot go out, or null. It never depends on whether the
 * address has an account: the wait counts every request, the refused by Auth
 * included, and is not shorter than the one Auth has between two emails.
 */
export function emailChangeBlocker(input: {
  currentEmail: string;
  email: string;
  metadata: unknown;
  now: number;
}): string | null {
  if (input.email === input.currentEmail.toLowerCase()) return emailChangeCopy.errors.same;
  const wait = resendWaitSeconds(
    lastRequest(input.metadata)?.at,
    input.now,
    RESEND_COOLDOWN_SECONDS,
  );
  return wait > 0 ? emailChangeCopy.errors.wait(wait) : null;
}

/** What confirming one of the two addresses did. */
export type EmailChangeOutcome = 'half' | 'done' | 'error';

/**
 * Auth's answer to one confirmation: an error, a session (the second address:
 * the email changed) or neither (the first one: the other is missing).
 */
export function emailChangeOutcome(answer: {
  error: unknown;
  session: unknown;
}): EmailChangeOutcome {
  if (answer.error) return 'error';
  return answer.session ? 'done' : 'half';
}

/**
 * The same for Supabase's own link (the default template, which the hosted
 * project sends until its template is pasted): Auth already confirmed the
 * address and redirects here with `error`, `code` (the change is done) or
 * `message` (the other address is missing). Null when there is none of them.
 */
export function emailChangeRedirectOutcome(
  has: (name: 'error' | 'code' | 'message') => boolean,
): EmailChangeOutcome | null {
  if (has('error')) return 'error';
  if (has('code')) return 'done';
  return has('message') ? 'half' : null;
}
