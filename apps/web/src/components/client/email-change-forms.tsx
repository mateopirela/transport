'use client';

import {
  EMAIL_CODE_LENGTH,
  emailChangeCopy,
  type EmailChangeOutcome,
  type EmailChangeSide,
} from '@transport/shared';
import Link from 'next/link';
import { useActionState } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import {
  confirmEmailChangeCode,
  confirmEmailChangeLink,
  requestEmailChange,
} from '@/lib/auth/email-change';
import { paths } from '@/lib/routing';
import { submitWithoutReset } from '@/lib/submit-without-reset';

const c = emailChangeCopy;

/** "Cambiar correo". What was typed stays, saved or refused: it is also how to ask again. */
export function EmailChangeForm({ pendingEmail }: { pendingEmail: string | null }) {
  const [state, action, pending] = useActionState(requestEmailChange, {});
  const error = state.fieldErrors?.email;
  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-4" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Field label={c.field} htmlFor="new-email" error={error}>
        <Input
          id="new-email"
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={state.values?.email ?? pendingEmail ?? undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? fieldHelpId('new-email') : undefined}
        />
      </Field>
      <Button type="submit" loading={pending}>
        {pending ? c.pending : c.submit}
      </Button>
    </form>
  );
}

/** The code of one of the two messages; `address` is the inbox it went to. */
export function EmailChangeCodeForm({ side, address }: { side: EmailChangeSide; address: string }) {
  const [state, action, pending] = useActionState(confirmEmailChangeCode, {});
  const id = `email-code-${side}`;
  const error = state.fieldErrors?.code;
  if (state.message) return <Notice tone="success">{state.message}</Notice>;
  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-3" noValidate>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="side" value={side} />
      <Field
        label={<span className="break-all">{c.codes.current(address)}</span>}
        htmlFor={id}
        error={error}
      >
        <Input
          id={id}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={EMAIL_CODE_LENGTH + 1}
          defaultValue={state.values?.code}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? fieldHelpId(id) : undefined}
        />
      </Field>
      <Button type="submit" variant="secondary" loading={pending}>
        {pending ? c.codes.pending : c.codes.submit}
      </Button>
    </form>
  );
}

/** What confirming with a link did, and the way on. */
export function EmailChangeResult({ outcome }: { outcome: EmailChangeOutcome }) {
  return (
    <div className="space-y-5">
      <Notice tone={outcome === 'error' ? 'error' : 'success'}>{c.link[outcome]}</Notice>
      <Link
        href={paths.home}
        className={buttonVariants({ variant: 'secondary', className: 'w-full' })}
      >
        {c.link.goOn}
      </Link>
    </div>
  );
}

/**
 * The link of one of the two messages. A button and not the visit alone: mail
 * filters open the links of a message on their own.
 */
export function EmailChangeLinkForm({ tokenHash }: { tokenHash: string }) {
  const [state, action, pending] = useActionState(confirmEmailChangeLink, {});
  if (state.outcome) return <EmailChangeResult outcome={state.outcome} />;
  return (
    <form action={action} className="space-y-5">
      <p className="text-callout text-text">{c.link.confirmDescription}</p>
      <input type="hidden" name="tokenHash" value={tokenHash} />
      <Button type="submit" className="w-full" loading={pending}>
        {pending ? c.link.pending : c.link.submit}
      </Button>
    </form>
  );
}
