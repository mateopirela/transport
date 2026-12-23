'use client';

import { clientAdminTransferCopy } from '@transport/shared';
import { useActionState, useId, type ReactNode } from 'react';

import { InvitationLink } from '@/components/client/invitation-link';
import { Button } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  inviteClientSuccessor,
  recoverClientAdministration,
  transferClientAdministration,
} from '@/lib/client/admin-transfer-actions';
import type { ClientInvitationState } from '@/lib/client/team-actions';
import type { FormState } from '@/lib/forms';

const c = clientAdminTransferCopy;

/** The main administrator gives the administration to this employee (N9). */
export function TransferAdministrationForm({ userId, name }: { userId: string; name: string }) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(
    transferClientAdministration,
    {},
  );
  const t = c.transfer;
  const error = state.fieldErrors?.password;
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="userId" value={userId} />
      <Field label={t.passwordLabel} htmlFor={id} hint={t.passwordHint} error={error}>
        <Input
          id={id}
          name="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldHelpId(id)}
        />
      </Field>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <ConfirmSubmit
        variant="destructive"
        destructive
        loading={pending}
        title={t.confirmTitle(name)}
        description={t.confirmDescription(name)}
        confirmLabel={t.confirm}
        skip={(data) => !data.get('password')}
      >
        {pending ? t.pending : t.submit}
      </ConfirmSubmit>
    </form>
  );
}

function Check({ name, error, children }: { name: string; error?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex cursor-pointer items-start gap-3 text-subhead text-text">
        <input
          id={id}
          type="checkbox"
          name={name}
          className="mt-0.5 size-4 shrink-0 accent-accent"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {children}
      </label>
      {error && (
        <p id={`${id}-error`} className="text-footnote text-red-text">
          {error}
        </p>
      )}
    </div>
  );
}

/** Logística or the admin names another main administrator, and why (N9). */
export function RecoverAdministrationForm({
  companyId,
  principal,
  candidates,
}: {
  companyId: string;
  principal: { userId: string; name: string } | null;
  candidates: readonly { userId: string; label: string }[];
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(
    recoverClientAdministration,
    {},
  );
  const t = c.recovery;
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="companyId" value={companyId} />
      {principal && <input type="hidden" name="expectedPrincipal" value={principal.userId} />}
      <Field label={t.choose} htmlFor={`${id}-user`} error={errors.userId}>
        <Select
          // A native select keeps its first option on the reset after the action.
          key={state.values?.userId}
          id={`${id}-user`}
          name="userId"
          defaultValue={state.values?.userId ?? ''}
          aria-invalid={errors.userId ? true : undefined}
          aria-describedby={fieldHelpId(`${id}-user`)}
        >
          <option value="">{t.choosePlaceholder}</option>
          {candidates.map((person) => (
            <option key={person.userId} value={person.userId}>
              {person.label}
            </option>
          ))}
        </Select>
      </Field>
      <Check name="identity" error={errors.identity}>
        {t.identity}
      </Check>
      <Check name="representation" error={errors.representation}>
        {t.representation}
      </Check>
      <Field label={t.reason} htmlFor={`${id}-reason`} hint={t.reasonHint} error={errors.reason}>
        <Textarea
          id={`${id}-reason`}
          name="reason"
          maxLength={1000}
          defaultValue={state.values?.reason}
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={fieldHelpId(`${id}-reason`)}
        />
      </Field>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <ConfirmSubmit
        variant="destructive"
        destructive
        loading={pending}
        title={t.confirmTitle}
        description={t.confirmDescription(principal?.name ?? null)}
        confirmLabel={t.confirm}
        skip={(data) =>
          !data.get('userId') ||
          !data.get('identity') ||
          !data.get('representation') ||
          String(data.get('reason') ?? '').trim().length < 10
        }
      >
        {pending ? t.pending : t.submit}
      </ConfirmSubmit>
    </form>
  );
}

/** The link for a new person in charge who has no account (N9). */
export function InviteSuccessorForm({
  companyId,
  companyName,
}: {
  companyId: string;
  companyName: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<ClientInvitationState, FormData>(
    inviteClientSuccessor,
    {},
  );
  const t = c.recovery.invite;
  const error = state.fieldErrors?.inviteeName;
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="companyId" value={companyId} />
      <Field label={t.nameLabel} htmlFor={id} error={error}>
        <Input
          id={id}
          name="inviteeName"
          autoComplete="off"
          maxLength={200}
          defaultValue={state.values?.inviteeName}
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldHelpId(id)}
        />
      </Field>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.link && state.expiresAt && (
        <InvitationLink link={state.link} expiresAt={state.expiresAt} companyName={companyName} />
      )}
      <Button type="submit" variant="secondary" loading={pending}>
        {pending ? t.pending : t.submit}
      </Button>
    </form>
  );
}
