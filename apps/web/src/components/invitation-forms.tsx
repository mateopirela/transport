'use client';

import {
  accessResetFormSchema,
  authCopy,
  operatorRedeemFormSchema,
  TERMS_VERSION,
  type RedeemableKind,
} from '@transport/shared';
import Link from 'next/link';
import { useState } from 'react';

import { Field, TermsCheckbox } from '@/components/auth-forms';
import { Button, buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { formEntries, invalidForm, type FormState } from '@/lib/forms';
import { redeemInvitation, type RedeemOutcome } from '@/lib/auth/redeem';

const f = authCopy.fields;
const c = authCopy.invitation;

/** Deep link that opens the app once the account exists (apps/mobile, scheme `transport`). */
const OPEN_APP_LINK = 'transport://sign-in';

/**
 * Link kinds this form redeems. `logistics` is the Logistics employee
 * variant: it asks only for name, email, phone and password, and after the
 * redeem it leads to the regular web sign-in (with the second factor).
 */
export type RedeemFormKind = RedeemableKind | 'logistics';

/**
 * Operator links are redeemed from the browser straight against the Edge
 * Function `redeem-invitation` (without a session, like the app does), so
 * the rate limit per address sees the person and not the web server. The
 * fields are validated with the shared schemas before the call.
 */
export function RedeemForm({ token, kind }: { token: string; kind: RedeemFormKind }) {
  const [state, setState] = useState<FormState>({});
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<RedeemOutcome | null>(null);
  const isReset = kind === 'reset';
  const isLogistics = kind === 'logistics';
  const copy = isReset ? c.reset : c.operator;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entries = formEntries(new FormData(event.currentTarget));
    const schema = isReset ? accessResetFormSchema : operatorRedeemFormSchema;
    const parsed = schema.safeParse(entries);
    if (!parsed.success) {
      setState(invalidForm(parsed.error, entries));
      return;
    }
    setPending(true);
    setState({});
    const { passwordConfirmation: _confirmation, ...values } = parsed.data;
    // I1: a new operator account keeps the version of the terms it accepted;
    // the checkbox itself stays here.
    const { acceptTerms, ...account } = values as typeof values & { acceptTerms?: true };
    const outcome = await redeemInvitation({
      token,
      ...account,
      ...(acceptTerms ? { termsVersion: TERMS_VERSION } : {}),
    });
    setPending(false);
    if (outcome.ok) setDone(outcome);
    else setState({ error: c.errors[outcome.error], values: entries });
  }

  if (done) {
    return (
      <div className="space-y-4">
        <Notice tone="success">{copy.doneTitle}</Notice>
        <p className="text-callout text-text-dim">{copy.doneDescription}</p>
        {isLogistics ? (
          <Link href="/login" className={buttonVariants({ className: 'w-full' })}>
            {authCopy.signUp.signInLink}
          </Link>
        ) : (
          <a href={OPEN_APP_LINK} className={buttonVariants({ className: 'w-full' })}>
            {c.operator.openApp}
          </a>
        )}
      </div>
    );
  }

  return (
    // `post`: a send before the page is interactive never puts the password in the URL.
    <form method="post" onSubmit={(event) => void submit(event)} className="space-y-5" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {!isReset && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="fullName" autoComplete="name" label={f.fullName} state={state} />
          <Field name="phone" type="tel" autoComplete="tel" label={f.phone} state={state} />
          <Field
            name="email"
            type="email"
            autoComplete="email"
            label={isLogistics ? f.email : f.optionalEmail}
            state={state}
            className="sm:col-span-2"
          />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="password"
          type="password"
          autoComplete="new-password"
          label={isReset ? f.newPassword : f.password}
          hint={f.passwordHint}
          state={state}
        />
        <Field
          name="passwordConfirmation"
          type="password"
          autoComplete="new-password"
          label={f.passwordConfirmation}
          state={state}
        />
      </div>
      {!isReset && <TermsCheckbox state={state} />}
      <Button type="submit" className="mt-2 w-full" disabled={pending} loading={pending}>
        {pending ? copy.pending : copy.submit}
      </Button>
      <p className="text-subhead">
        <Link href="/login" className="font-semibold text-accent-text hover:underline">
          {authCopy.signUp.signInLink}
        </Link>
      </p>
    </form>
  );
}
