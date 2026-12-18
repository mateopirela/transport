'use client';

import { useId, useState, useTransition } from 'react';

export type TeamPermissionOption = {
  key: string;
  label: string;
  description?: string;
};

export type TeamPermissionGroup = {
  id: string;
  label: string;
  description?: string;
  permissions: TeamPermissionOption[];
};

export type TeamMemberPermissions = {
  userId: string;
  name: string;
  email?: string | null;
  permissions: string[];
};

export type SaveTeamPermissionsResult = { ok: true } | { ok: false; error: string };

export type TeamPermissionsFormLabels = {
  empty: string;
  save: string;
  saving: string;
  saved: string;
  genericError: string;
  selectAll: string;
  clearAll: string;
};

export type TeamPermissionsFormProps = {
  members: TeamMemberPermissions[];
  groups: TeamPermissionGroup[];
  labels: TeamPermissionsFormLabels;
  onSave: (input: { userId: string; permissions: string[] }) => Promise<SaveTeamPermissionsResult>;
};

type Status = { kind: 'idle' } | { kind: 'saved' } | { kind: 'error'; message: string };

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

function MemberPermissionsCard({
  member,
  groups,
  labels,
  onSave,
}: {
  member: TeamMemberPermissions;
  groups: TeamPermissionGroup[];
  labels: TeamPermissionsFormLabels;
  onSave: TeamPermissionsFormProps['onSave'];
}) {
  const baseId = useId();
  const [saved, setSaved] = useState<ReadonlySet<string>>(() => new Set(member.permissions));
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(member.permissions));
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [pending, startTransition] = useTransition();

  const allKeys = groups.flatMap((group) => group.permissions.map((p) => p.key));
  const dirty = !sameSet(saved, selected);

  function toggle(key: string, checked: boolean) {
    setStatus({ kind: 'idle' });
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function setMany(keys: string[], checked: boolean) {
    setStatus({ kind: 'idle' });
    setSelected((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const permissions = allKeys.filter((key) => selected.has(key));
    startTransition(async () => {
      try {
        const result = await onSave({ userId: member.userId, permissions });
        if (result.ok) {
          setSaved(new Set(permissions));
          setSelected(new Set(permissions));
          setStatus({ kind: 'saved' });
        } else {
          setStatus({ kind: 'error', message: result.error || labels.genericError });
        }
      } catch {
        setStatus({ kind: 'error', message: labels.genericError });
      }
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-lg border border-neutral-200 bg-white p-4"
      aria-labelledby={`${baseId}-title`}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`${baseId}-title`} className="text-base font-semibold text-neutral-900">
            {member.name}
          </h3>
          {member.email ? <p className="text-sm text-neutral-500">{member.email}</p> : null}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="text-sm text-neutral-600 underline disabled:opacity-50"
            onClick={() => setMany(allKeys, true)}
            disabled={pending}
          >
            {labels.selectAll}
          </button>
          <button
            type="button"
            className="text-sm text-neutral-600 underline disabled:opacity-50"
            onClick={() => setMany(allKeys, false)}
            disabled={pending}
          >
            {labels.clearAll}
          </button>
        </div>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        {groups.map((group) => (
          <fieldset key={group.id} className="space-y-2 rounded-md border border-neutral-100 p-3">
            <legend className="px-1 text-sm font-medium text-neutral-800">{group.label}</legend>
            {group.description ? (
              <p className="text-xs text-neutral-500">{group.description}</p>
            ) : null}
            <ul className="space-y-2">
              {group.permissions.map((permission) => {
                const inputId = `${baseId}-${permission.key}`;
                return (
                  <li key={permission.key} className="flex items-start gap-2">
                    <input
                      id={inputId}
                      type="checkbox"
                      name="permissions"
                      value={permission.key}
                      className="mt-1 h-4 w-4"
                      checked={selected.has(permission.key)}
                      disabled={pending}
                      onChange={(event) => toggle(permission.key, event.target.checked)}
                    />
                    <label htmlFor={inputId} className="text-sm text-neutral-800">
                      <span className="block font-medium">{permission.label}</span>
                      {permission.description ? (
                        <span className="block text-xs text-neutral-500">
                          {permission.description}
                        </span>
                      ) : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>

      <footer className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending || !dirty}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {pending ? labels.saving : labels.save}
        </button>
        <p role="status" aria-live="polite" className="text-sm">
          {status.kind === 'saved' ? (
            <span className="text-green-700">{labels.saved}</span>
          ) : null}
          {status.kind === 'error' ? (
            <span className="text-red-700">{status.message}</span>
          ) : null}
        </p>
      </footer>
    </form>
  );
}

export function TeamPermissionsForm({ members, groups, labels, onSave }: TeamPermissionsFormProps) {
  if (members.length === 0) {
    return <p className="text-sm text-neutral-500">{labels.empty}</p>;
  }

  return (
    <div className="space-y-6">
      {members.map((member) => (
        <MemberPermissionsCard
          key={member.userId}
          member={member}
          groups={groups}
          labels={labels}
          onSave={onSave}
        />
      ))}
    </div>
  );
}

export default TeamPermissionsForm;