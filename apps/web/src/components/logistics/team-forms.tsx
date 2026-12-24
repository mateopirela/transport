'use client';

import {
  canOpenLogisticsTab,
  centsToPesosInput,
  effectiveLogisticsPermissions,
  formatDateTime,
  LOGISTICS_TABS,
  logisticsCopy,
  permissionsOfTab,
  toggleLogisticsPermission,
  toggleLogisticsTab,
  type LogisticsPermission,
} from '@transport/shared';
import { useActionState, useId, useState } from 'react';

import { checkboxChip } from '@/components/carrier/checkbox-list';
import { Button } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import type { FormState } from '@/lib/forms';
import { submitWithoutReset } from '@/lib/submit-without-reset';
import { useHydrated } from '@/lib/use-hydrated';
import {
  issueEmployeeInvitationAction,
  revokeEmployeeInvitationAction,
  saveLimitsAction,
  savePermissionsAction,
  setEmployeeAccessAction,
  type EmployeeInvitationState,
} from '@/lib/logistics/team-actions';

const c = logisticsCopy.team;

/** Every permission that can be ticked, in tab order. */
const ALL_PERMISSIONS: readonly LogisticsPermission[] = LOGISTICS_TABS.flatMap((tab) =>
  permissionsOfTab(tab),
);

/**
 * Quick starting points for the editor. They only fill the boxes: nothing is
 * saved until "Guardar". Authorizing payments is never part of a template; it
 * has to be ticked on purpose.
 */
const PERMISSION_TEMPLATES: readonly {
  id: string;
  label: string;
  permissions: readonly LogisticsPermission[];
}[] = [
  {
    id: 'operational',
    label: 'Operativo (sin autorizar pagos)',
    permissions: ALL_PERMISSIONS.filter((perm) => perm !== 'finance.authorize'),
  },
  { id: 'none', label: 'Sin permisos', permissions: [] },
];

/** Issues the link of an employee and shows it once, with "Copiar" (L2; its button is the primary of Equipo). */
export function EmployeeInviteForm() {
  const id = useId();
  const [state, action, pending] = useActionState<EmployeeInvitationState, FormData>(
    issueEmployeeInvitationAction,
    {},
  );
  const [copied, setCopied] = useState(false);
  const t = c.invite;

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function share(link: string) {
    if (typeof navigator.share !== 'function') return copy(link);
    await navigator.share({ text: t.shareMessage(link) }).catch(() => undefined);
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label={t.nameLabel} htmlFor={`${id}-name`} hint={t.nameHint}>
        <Input
          id={`${id}-name`}
          name="inviteeName"
          autoComplete="off"
          maxLength={200}
          aria-describedby={fieldHelpId(`${id}-name`)}
        />
      </Field>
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
              data-testid="employee-invitation-link"
              onFocus={(event) => event.currentTarget.select()}
              className="tabular-nums"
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
            {copied && (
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
export function RevokeInvitationForm({ invitationId }: { invitationId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    revokeEmployeeInvitationAction,
    {},
  );
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="invitationId" value={invitationId} />
      {state.error && <span className="text-footnote text-red-text">{state.error}</span>}
      <Button type="submit" variant="secondary" size="sm" loading={pending}>
        {pending ? c.pending.revokePending : c.pending.revoke}
      </Button>
    </form>
  );
}

/**
 * What an employee sees and does (M1b): a switch per tab and, under the ones
 * that are on, what they may do there. The switch is not stored: it is on when
 * the ticked permissions open the tab, and it gives or takes them. Controlled:
 * React resets uncontrolled inputs after a submit, which would lose what was
 * ticked if the save failed.
 */
export function PermissionsForm({
  userId,
  held,
  disabled,
}: {
  userId: string;
  held: readonly string[];
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(savePermissionsAction, {});
  const [checked, setChecked] = useState<readonly string[]>(() =>
    effectiveLogisticsPermissions(held),
  );
  const hydrated = useHydrated();
  const m = c.member;
  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-6" noValidate>
      <input type="hidden" name="userId" value={userId} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      {checked.map((perm) => (
        <input key={perm} type="hidden" name="permissions" value={perm} />
      ))}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Plantillas">
        <span className="text-footnote text-text-dim">Plantillas:</span>
        {PERMISSION_TEMPLATES.map((template) => (
          <Button
            key={template.id}
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || !hydrated}
            onClick={() => setChecked(effectiveLogisticsPermissions(template.permissions))}
          >
            {template.label}
          </Button>
        ))}
      </div>
      <div className="divide-y divide-separator border-y">
        {LOGISTICS_TABS.map((tab) => {
          const perms: LogisticsPermission[] = permissionsOfTab(tab);
          if (perms.length === 0) return null;
          const on = canOpenLogisticsTab(tab, { principal: false, permissions: checked });
          return (
            <fieldset key={tab} className="space-y-3 py-4" disabled={disabled || !hydrated}>
              <legend className="sr-only">{logisticsCopy.tabs[tab]}</legend>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <label className="flex cursor-pointer items-center gap-2.5 text-subhead font-semibold text-text">
                  <input
                    type="checkbox"
                    className="size-4 accent-accent"
                    checked={on}
                    aria-label={m.tabSwitch(logisticsCopy.tabs[tab])}
                    onChange={(event) =>
                      setChecked(toggleLogisticsTab(checked, tab, event.target.checked))
                    }
                  />
                  {logisticsCopy.tabs[tab]}
                </label>
                {!on && <span className="text-footnote text-text-dim">{m.tabOff}</span>}
              </div>
              {on && (
                <>
                  <div className="flex flex-wrap gap-2 sm:pl-6">
                    {perms.map((perm) => (
                      <label key={perm} className={checkboxChip}>
                        <input
                          type="checkbox"
                          className="size-4 accent-accent"
                          checked={checked.includes(perm)}
                          onChange={(event) =>
                            setChecked(
                              toggleLogisticsPermission(checked, perm, event.target.checked),
                            )
                          }
                        />
                        {logisticsCopy.permissions[perm].label}
                      </label>
                    ))}
                  </div>
                  <ul className="space-y-0.5 text-footnote text-text-dim sm:pl-6">
                    {perms.map((perm) => (
                      <li key={perm}>
                        <span className="font-semibold text-text">
                          {logisticsCopy.permissions[perm].label}
                        </span>
                        : {logisticsCopy.permissions[perm].description}
                      </li>
                    ))}
                  </ul>
                  {tab === 'finance' && checked.includes('finance.authorize') && (
                    <Notice tone="pending" className="sm:ml-6">
                      {logisticsCopy.authorizeWarning}
                    </Notice>
                  )}
                </>
              )}
            </fieldset>
          );
        })}
      </div>
      <p className="text-footnote text-text-dim">{logisticsCopy.principalOnly}</p>
      <Button type="submit" variant="primary" loading={pending} disabled={disabled || !hydrated}>
        {pending ? m.permissionsPending : m.permissionsSubmit}
      </Button>
    </form>
  );
}

/** The two limits of an employee, in pesos. */
export function LimitsForm({
  userId,
  rateChangeLimitCents,
  minMarginCents,
  disabled,
}: {
  userId: string;
  rateChangeLimitCents: number;
  minMarginCents: number | null;
  disabled: boolean;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveLimitsAction, {});
  const m = c.member;
  const rateError = state.fieldErrors?.rateLimit;
  const marginError = state.fieldErrors?.minMargin;
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="userId" value={userId} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={m.rateLimitLabel}
          htmlFor={`${id}-rate`}
          error={rateError}
          hint={m.rateLimitHint}
        >
          <Input
            id={`${id}-rate`}
            name="rateLimit"
            inputMode="decimal"
            defaultValue={state.values?.rateLimit ?? centsToPesosInput(rateChangeLimitCents)}
            aria-invalid={rateError ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-rate`)}
            disabled={disabled}
          />
        </Field>
        <Field
          label={m.minMarginLabel}
          htmlFor={`${id}-margin`}
          error={marginError}
          hint={m.minMarginHint}
        >
          <Input
            id={`${id}-margin`}
            name="minMargin"
            inputMode="decimal"
            defaultValue={
              state.values?.minMargin ??
              (minMarginCents === null ? '' : centsToPesosInput(minMarginCents))
            }
            aria-invalid={marginError ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-margin`)}
            disabled={disabled}
          />
        </Field>
      </div>
      <Button type="submit" variant="secondary" loading={pending} disabled={disabled}>
        {pending ? m.limitsPending : m.limitsSubmit}
      </Button>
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
  const [state, action, pending] = useActionState<FormState, FormData>(setEmployeeAccessAction, {});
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
