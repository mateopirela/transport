'use client';

import {
  canGrantClientPermission,
  CLIENT_PERMISSION_GROUPS,
  CLIENT_PERMISSIONS,
  clientPermissionsOfGroup,
  clientTeamCopy,
  formatDateTime,
  requiredClientPermission,
  toggleClientPermission,
  type ClientAccess,
  type ClientPermission,
} from '@transport/shared';
import { startTransition, useActionState, useId, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import {
  inviteClientEmployee,
  revokeClientInvitation,
  saveClientPermissions,
  setClientEmployeeAccess,
  type ClientInvitationState,
} from '@/lib/client/team-actions';
import type { FormState } from '@/lib/forms';

const c = clientTeamCopy;

/**
 * Sends the form without the reset React does after a form action: the reset
 * puts the checkboxes back to what they were on load, controlled or not, and
 * the next save would then send the old set of permissions.
 */
function submitWithoutReset(action: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };
}

/**
 * The permissions, grouped as the bar is. Ticking one ticks the one it needs
 * and clearing one clears what depended on it, as the database does. What the
 * viewer may not give is shown disabled; if the person already holds it, it
 * stays (a hidden field sends it, since a disabled box does not).
 */
function PermissionFields({
  viewer,
  checked,
  onChange,
  disabled = false,
}: {
  viewer: ClientAccess;
  checked: readonly string[];
  onChange: (next: ClientPermission[]) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const mine = CLIENT_PERMISSIONS.filter((perm) => canGrantClientPermission(viewer, perm));
  const locked = (perm: ClientPermission) => {
    if (!mine.includes(perm)) return true;
    // Clearing it would clear one the viewer may not take away.
    return CLIENT_PERMISSIONS.some(
      (other) =>
        checked.includes(other) &&
        requiredClientPermission(other) === perm &&
        !mine.includes(other),
    );
  };
  const kept = CLIENT_PERMISSIONS.filter((perm) => checked.includes(perm) && locked(perm));
  return (
    <div className="space-y-5">
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              onChange(CLIENT_PERMISSIONS.filter((p) => mine.includes(p) || kept.includes(p)))
            }
          >
            {c.form.all}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => onChange(kept)}>
            {c.form.none}
          </Button>
        </div>
      )}
      {CLIENT_PERMISSION_GROUPS.map((group) => (
        <fieldset key={group} disabled={disabled} className="border bg-cell">
          <legend className="sr-only">{c.groups[group]}</legend>
          <p aria-hidden className="border-b px-4 py-2 text-label text-text-dim">
            {c.groups[group]}
          </p>
          <div className="divide-y divide-separator">
            {clientPermissionsOfGroup(group).map((perm) => {
              const off = locked(perm);
              return (
                <label
                  key={perm}
                  htmlFor={`${id}-${perm}`}
                  className="flex cursor-pointer items-start gap-3 px-4 py-3 has-disabled:cursor-not-allowed has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-text"
                >
                  <input
                    id={`${id}-${perm}`}
                    type="checkbox"
                    name="permissions"
                    value={perm}
                    className="mt-0.5 size-4 shrink-0 accent-accent"
                    checked={checked.includes(perm)}
                    disabled={off}
                    aria-describedby={`${id}-${perm}-help`}
                    onChange={(event) =>
                      onChange(toggleClientPermission(checked, perm, event.target.checked))
                    }
                  />
                  {off && checked.includes(perm) && (
                    <input type="hidden" name="permissions" value={perm} />
                  )}
                  <span className="space-y-0.5">
                    <span className="block text-subhead font-semibold text-text">
                      {c.permissions[perm].label}
                    </span>
                    <span id={`${id}-${perm}-help`} className="block text-footnote text-text-dim">
                      {c.permissions[perm].description}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {!disabled && !viewer.principal && (
        <p className="text-footnote text-text-dim">{c.form.cannotGrant}</p>
      )}
    </div>
  );
}

/** "Invitar empleado": the name, the permissions and, once, the link to share. */
export function InviteEmployeeForm({
  viewer,
  companyName,
}: {
  viewer: ClientAccess;
  companyName: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<ClientInvitationState, FormData>(
    inviteClientEmployee,
    {},
  );
  const [checked, setChecked] = useState<ClientPermission[]>([]);
  // Once a link exists, the form is empty again for the next employee.
  const [shown, setShown] = useState(state.link);
  if (state.link !== shown) {
    setShown(state.link);
    if (state.link) setChecked([]);
  }
  const [copied, setCopied] = useState<string | null>(null);
  const t = c.invite;
  const nameError = state.fieldErrors?.inviteeName;

  async function copy(link: string) {
    await navigator.clipboard.writeText(link).then(
      () => setCopied(link),
      () => setCopied(null),
    );
  }

  async function share(link: string) {
    if (typeof navigator.share !== 'function') return copy(link);
    await navigator.share({ text: t.shareMessage(companyName, link) }).catch(() => undefined);
  }

  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-5" noValidate>
      <Field label={t.nameLabel} htmlFor={`${id}-name`} error={nameError}>
        <Input
          key={state.link}
          id={`${id}-name`}
          name="inviteeName"
          autoComplete="off"
          maxLength={200}
          defaultValue={state.values?.inviteeName}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={fieldHelpId(`${id}-name`)}
        />
      </Field>
      <div className="space-y-2">
        <p className="text-subhead font-semibold text-text">{t.permissionsLabel}</p>
        <PermissionFields viewer={viewer} checked={checked} onChange={setChecked} />
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.link && state.expiresAt && (
        <div className="space-y-3 border bg-surface-high px-4 py-4">
          <Field
            label={t.linkLabel}
            htmlFor={`${id}-link`}
            hint={`${t.validUntil(formatDateTime(state.expiresAt))}. ${t.onlyOnce}`}
          >
            <Input
              id={`${id}-link`}
              readOnly
              value={state.link}
              data-testid="client-invitation-link"
              aria-describedby={fieldHelpId(`${id}-link`)}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void copy(state.link ?? '')}
            >
              {t.copy}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void share(state.link ?? '')}
            >
              {t.share}
            </Button>
            {copied === state.link && (
              <span className="text-footnote text-text" role="status">
                {t.copied}
              </span>
            )}
          </div>
        </div>
      )}
      <Button type="submit" variant={state.link ? 'secondary' : 'primary'} loading={pending}>
        {pending ? t.pending : state.link ? t.another : t.submit}
      </Button>
    </form>
  );
}

/** "Revocar" next to a pending link. */
export function RevokeInvitationForm({
  invitationId,
  name,
}: {
  invitationId: string;
  name: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(revokeClientInvitation, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="invitationId" value={invitationId} />
      {state.error && (
        <span role="alert" className="text-footnote text-red-text">
          {state.error}
        </span>
      )}
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        loading={pending}
        aria-label={`${c.pending.revoke}: ${name}`}
      >
        {pending ? c.pending.revokePending : c.pending.revoke}
      </Button>
    </form>
  );
}

/** The permissions of one employee; read-only when the viewer may not change them. */
export function PermissionsForm({
  viewer,
  userId,
  held,
  editable,
}: {
  viewer: ClientAccess;
  userId: string;
  held: readonly string[];
  editable: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveClientPermissions, {});
  const [checked, setChecked] = useState<readonly string[]>(held);
  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-5" noValidate>
      <input type="hidden" name="userId" value={userId} />
      <PermissionFields
        viewer={viewer}
        checked={checked}
        onChange={setChecked}
        disabled={!editable}
      />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      {editable && (
        <Button type="submit" variant="primary" loading={pending}>
          {pending ? c.member.pending : c.member.submit}
        </Button>
      )}
    </form>
  );
}

/** Deactivate (asks first) or reactivate an employee. */
export function AccessForm({
  userId,
  name,
  active,
}: {
  userId: string;
  name: string;
  active: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(setClientEmployeeAccess, {});
  const m = c.member;
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="userId" value={userId} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      {active ? (
        <ConfirmSubmit
          name="access"
          value="deactivate"
          variant="destructive"
          destructive
          loading={pending}
          title={m.deactivateTitle}
          description={m.deactivateDescription(name)}
          confirmLabel={m.deactivateConfirm}
        >
          {pending ? m.deactivatePending : m.deactivate}
        </ConfirmSubmit>
      ) : (
        <Button
          type="submit"
          name="access"
          value="reactivate"
          variant="secondary"
          loading={pending}
        >
          {pending ? m.reactivatePending : m.reactivate}
        </Button>
      )}
    </form>
  );
}
