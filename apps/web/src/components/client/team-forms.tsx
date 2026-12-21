'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  CLIENT_PERMISSIONS,
  CLIENT_PERMISSION_PRESETS,
  clientTeamCopy,
  type ClientPermission,
} from '@transport/shared';

import {
  deactivateClientMemberAction,
  inviteClientEmployeeAction,
  reactivateClientMemberAction,
  revokeClientInvitationAction,
  setClientMemberPermissionsAction,
} from '@/lib/client/team-actions';

const t = clientTeamCopy;

const inputClass =
  'w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none';
const primaryButton =
  'rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50';
const secondaryButton =
  'rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-50 disabled:opacity-50';
const dangerButton =
  'rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50';

function formatExpiry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-MX', {
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(date);
}

function ErrorMessage({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-red-600">
      {message}
    </p>
  );
}

type PermissionsMatrixProps = {
  value: ClientPermission[];
  onChange: (next: ClientPermission[]) => void;
  disabled?: boolean;
};

export function PermissionsMatrix({ value, onChange, disabled = false }: PermissionsMatrixProps) {
  const selected = new Set<ClientPermission>(value);

  function toggle(permission: ClientPermission) {
    const next = new Set(selected);
    if (next.has(permission)) next.delete(permission);
    else next.add(permission);
    onChange(CLIENT_PERMISSIONS.filter((p) => next.has(p)));
  }

  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="text-sm font-medium text-neutral-900">{t.permissionsTitle}</legend>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={secondaryButton}
          onClick={() => onChange([...CLIENT_PERMISSION_PRESETS.full])}
        >
          {t.presets.full}
        </button>
        <button
          type="button"
          className={secondaryButton}
          onClick={() => onChange([...CLIENT_PERMISSION_PRESETS.readOnly])}
        >
          {t.presets.readOnly}
        </button>
      </div>
      <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200">
        {CLIENT_PERMISSIONS.map((permission) => {
          const id = `permission-${permission}`;
          return (
            <li key={permission} className="flex items-start gap-3 p-3">
              <input
                id={id}
                type="checkbox"
                className="mt-1 h-4 w-4"
                checked={selected.has(permission)}
                onChange={() => toggle(permission)}
              />
              <label htmlFor={id} className="flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-neutral-900">
                  {t.permissions[permission].label}
                </span>
                <span className="block text-xs text-neutral-600">
                  {t.permissions[permission].description}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

type InviteResult = { link: string; expiresAt: string };

export function InviteEmployeeForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [permissions, setPermissions] = useState<ClientPermission[]>([
    ...CLIENT_PERMISSION_PRESETS.readOnly,
  ]);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCopied(false);
    startTransition(async () => {
      const result = await inviteClientEmployeeAction({ email: email.trim(), permissions });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setInvite({ link: result.link, expiresAt: result.expiresAt });
      setEmail('');
      router.refresh();
    });
  }

  async function copyLink() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.link);
      setCopied(true);
    } catch {
      setCopied(false);
      setError(t.invite.copyFailed);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor="invite-email" className="text-sm font-medium text-neutral-900">
            {t.invite.emailLabel}
          </label>
          <input
            id="invite-email"
            type="email"
            required
            autoComplete="off"
            className={inputClass}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={pending}
          />
        </div>
        <PermissionsMatrix value={permissions} onChange={setPermissions} disabled={pending} />
        <ErrorMessage message={error} />
        <button type="submit" className={primaryButton} disabled={pending || email.trim() === ''}>
          {pending ? t.invite.submitting : t.invite.submit}
        </button>
      </form>

      {invite ? (
        <section
          aria-live="polite"
          className="space-y-2 rounded-md border border-green-200 bg-green-50 p-4"
        >
          <h3 className="text-sm font-semibold text-green-900">{t.invite.linkTitle}</h3>
          <p className="text-xs text-green-900">{t.invite.linkHint}</p>
          <div className="flex gap-2">
            <input
              readOnly
              aria-label={t.invite.linkTitle}
              className={inputClass}
              value={invite.link}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className={secondaryButton} onClick={copyLink}>
              {copied ? t.invite.copied : t.invite.copy}
            </button>
          </div>
          <p className="text-xs text-green-900">
            {t.invite.expiresLabel} {formatExpiry(invite.expiresAt)}
          </p>
        </section>
      ) : null}
    </div>
  );
}

type MemberPermissionsFormProps = {
  memberId: string;
  initialPermissions: ClientPermission[];
  disabled?: boolean;
};

export function MemberPermissionsForm({
  memberId,
  initialPermissions,
  disabled = false,
}: MemberPermissionsFormProps) {
  const router = useRouter();
  const [permissions, setPermissions] = useState<ClientPermission[]>(initialPermissions);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await setClientMemberPermissionsAction({ memberId, permissions });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PermissionsMatrix
        value={permissions}
        onChange={(next) => {
          setSaved(false);
          setPermissions(next);
        }}
        disabled={pending || disabled}
      />
      <ErrorMessage message={error} />
      {saved ? (
        <p role="status" className="text-sm text-green-700">
          {t.permissionsSaved}
        </p>
      ) : null}
      <button type="submit" className={primaryButton} disabled={pending || disabled}>
        {pending ? t.saving : t.savePermissions}
      </button>
    </form>
  );
}

type MemberStatusFormProps = {
  memberId: string;
  memberName: string;
  active: boolean;
};

export function MemberStatusForm({ memberId, memberName, active }: MemberStatusFormProps) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: typeof deactivateClientMemberAction) {
    setError(null);
    startTransition(async () => {
      const result = await action({ memberId });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setConfirming(false);
      router.refresh();
    });
  }

  if (!active) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-neutral-700">{t.deactivate.inactiveNotice}</p>
        <ErrorMessage message={error} />
        <button
          type="button"
          className={primaryButton}
          disabled={pending}
          onClick={() => run(reactivateClientMemberAction)}
        >
          {pending ? t.saving : t.deactivate.reactivate}
        </button>
      </div>
    );
  }

  if (!confirming) {
    return (
      <button type="button" className={secondaryButton} onClick={() => setConfirming(true)}>
        {t.deactivate.action}
      </button>
    );
  }

  return (
    <div role="alertdialog" aria-label={t.deactivate.title} className="space-y-3 rounded-md border border-red-200 bg-red-50 p-4">
      <h3 className="text-sm font-semibold text-red-900">{t.deactivate.title}</h3>
      <p className="text-sm text-red-900">
        {t.deactivate.confirmPrefix} {memberName}. {t.deactivate.confirmBody}
      </p>
      <ErrorMessage message={error} />
      <div className="flex gap-2">
        <button
          type="button"
          className={dangerButton}
          disabled={pending}
          onClick={() => run(deactivateClientMemberAction)}
        >
          {pending ? t.saving : t.deactivate.confirm}
        </button>
        <button
          type="button"
          className={secondaryButton}
          disabled={pending}
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
        >
          {t.deactivate.cancel}
        </button>
      </div>
    </div>
  );
}

export function RevokeInvitationButton({ invitationId }: { invitationId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleClick() {
    setError(null);
    startTransition(async () => {
      const result = await revokeClientInvitationAction({ invitationId });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-1">
      <button type="button" className={secondaryButton} disabled={pending} onClick={handleClick}>
        {pending ? t.saving : t.invite.revoke}
      </button>
      <ErrorMessage message={error} />
    </div>
  );
}