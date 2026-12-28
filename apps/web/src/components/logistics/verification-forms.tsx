'use client';

import {
  csfCheckCopy,
  formatDateTime,
  logisticsVerificationCopy,
  type CompanyInvitationKind,
  type CompanyReviewDecision,
} from '@transport/shared';
import { useActionState, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { FormState } from '@/lib/forms';
import {
  issueCompanyInvitationAction,
  reviewCompanyAction,
  revertAutomaticApprovalAction,
  reviewDocumentAction,
  revokeCompanyInvitationAction,
  type CompanyInvitationState,
} from '@/lib/logistics/verification-actions';

const c = logisticsVerificationCopy;
const k = c.decisions.confirm;

function Feedback({ state }: { state: FormState }) {
  const error = state.error ?? state.fieldErrors?.documentId ?? state.fieldErrors?.companyId;
  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
    </>
  );
}

function Notes({
  state,
  id,
  label,
  hint = c.decisions.notesHint,
}: {
  state: FormState;
  id: string;
  label: string;
  hint?: string;
}) {
  const error = state.fieldErrors?.notes;
  return (
    <Field label={label} htmlFor={id} error={error} hint={hint}>
      <Textarea
        id={id}
        name="notes"
        rows={2}
        maxLength={2000}
        defaultValue={state.values?.notes}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldHelpId(id)}
      />
    </Field>
  );
}

/**
 * Logística's decision on a pending document: approve, reject or ask for a
 * correction. Each button asks first, saying what the company will get. The
 * reason is required for the last two (the server answers with the field's
 * error; the RPC repeats it).
 */
export function LogisticsDocumentDecisionForm({
  documentId,
  companyId,
  requiresExpiry,
  expiresOn,
}: {
  documentId: string;
  companyId: string;
  requiresExpiry: boolean;
  expiresOn?: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(reviewDocumentAction, {});
  const expiryError = state.fieldErrors?.expiresOn;
  return (
    <form action={action} className="space-y-4 border-t pt-4" noValidate>
      <Feedback state={state} />
      <input type="hidden" name="documentId" value={documentId} />
      <input type="hidden" name="companyId" value={companyId} />
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <Notes state={state} id={`${id}-notes`} label={c.decisions.notes} />
        <Field
          label={c.decisions.expiresOn}
          htmlFor={`${id}-expires`}
          error={expiryError}
          hint={c.decisions.expiresOnHint}
        >
          <Input
            id={`${id}-expires`}
            name="expiresOn"
            type="date"
            defaultValue={state.values?.expiresOn ?? expiresOn}
            required={requiresExpiry}
            aria-invalid={expiryError ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-expires`)}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <ConfirmSubmit
          name="decision"
          value="approve"
          size="sm"
          disabled={pending}
          title={k.approveDocument.title}
          description={k.approveDocument.body}
          confirmLabel={k.approveDocument.confirm}
        >
          {c.decisions.approve}
        </ConfirmSubmit>
        <ConfirmSubmit
          name="decision"
          value="request_correction"
          size="sm"
          disabled={pending}
          title={k.requestCorrection.title}
          description={k.requestCorrection.body}
          confirmLabel={k.requestCorrection.confirm}
        >
          {c.decisions.requestCorrection}
        </ConfirmSubmit>
        <ConfirmSubmit
          name="decision"
          value="reject"
          size="sm"
          variant="destructive"
          destructive
          disabled={pending}
          title={k.rejectDocument.title}
          description={k.rejectDocument.body}
          confirmLabel={k.rejectDocument.confirm}
        >
          {c.decisions.reject}
        </ConfirmSubmit>
      </div>
    </form>
  );
}

/** Sends a constancia approved on its own back to the queue, with a reason (M3). */
export function RevertAutomaticApprovalForm({
  documentId,
  companyId,
}: {
  documentId: string;
  companyId: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(
    revertAutomaticApprovalAction,
    {},
  );
  const r = csfCheckCopy.revert;
  return (
    <form action={action} className="space-y-4 border-t pt-4" noValidate>
      <Feedback state={state} />
      <input type="hidden" name="documentId" value={documentId} />
      <input type="hidden" name="companyId" value={companyId} />
      <Notes state={state} id={`${id}-notes`} label={r.reason} hint={r.reasonHint} />
      <ConfirmSubmit
        name="decision"
        value="revert"
        size="sm"
        variant="destructive"
        destructive
        disabled={pending}
        title={r.title}
        description={r.body}
        confirmLabel={r.submit}
      >
        {r.submit}
      </ConfirmSubmit>
    </form>
  );
}

/** Logística's decision on a company in review: approve (the one primary of the file) or reject with a reason. */
export function LogisticsCompanyDecisionForm({
  companyId,
  decisions,
}: {
  companyId: string;
  decisions: readonly CompanyReviewDecision[];
}) {
  const id = useId();
  const [state, action, pending] = useActionState(reviewCompanyAction, {});
  const canReject = decisions.includes('reject');
  return (
    <form action={action} className="space-y-3" noValidate>
      <Feedback state={state} />
      <input type="hidden" name="companyId" value={companyId} />
      {canReject && <Notes state={state} id={`${id}-notes`} label={c.decisions.notes} />}
      <div className="flex flex-col gap-2 [&>button]:w-full">
        {decisions.includes('approve') && (
          <ConfirmSubmit
            name="decision"
            value="approve"
            variant="primary"
            disabled={pending}
            title={k.approveCompany.title}
            description={k.approveCompany.body}
            confirmLabel={k.approveCompany.confirm}
          >
            {c.decisions.approveCompany}
          </ConfirmSubmit>
        )}
        {canReject && (
          <ConfirmSubmit
            name="decision"
            value="reject"
            variant="destructive"
            destructive
            disabled={pending}
            title={k.rejectCompany.title}
            description={k.rejectCompany.body}
            confirmLabel={k.rejectCompany.confirm}
          >
            {c.decisions.rejectCompany}
          </ConfirmSubmit>
        )}
      </div>
    </form>
  );
}

/** Issues the link of a client or a carrier and shows it once, with "Copiar" (the one primary of Invitaciones). */
export function CompanyInviteForm() {
  const id = useId();
  const [state, action, pending] = useActionState<CompanyInvitationState, FormData>(
    issueCompanyInvitationAction,
    {},
  );
  const [copied, setCopied] = useState(false);
  const t = c.invitations.form;

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function share(link: string, kind: CompanyInvitationKind) {
    if (typeof navigator.share !== 'function') return copy(link);
    await navigator.share({ text: t.shareMessage(kind, link) }).catch(() => undefined);
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.kindLabel} htmlFor={`${id}-kind`}>
          <Select id={`${id}-kind`} name="kind" defaultValue="client_company">
            <option value="client_company">{t.kinds.client_company}</option>
            <option value="carrier_company">{t.kinds.carrier_company}</option>
          </Select>
        </Field>
        <Field label={t.nameLabel} htmlFor={`${id}-name`} hint={t.nameHint}>
          <Input
            id={`${id}-name`}
            name="inviteeName"
            autoComplete="off"
            maxLength={200}
            aria-describedby={fieldHelpId(`${id}-name`)}
          />
        </Field>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.link && state.expiresAt && state.kind && (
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
              data-testid="company-invitation-link"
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
              onClick={() => state.kind && void share(state.link ?? '', state.kind)}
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
export function RevokeCompanyInvitationForm({ invitationId }: { invitationId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    revokeCompanyInvitationAction,
    {},
  );
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="invitationId" value={invitationId} />
      {state.error && <span className="text-footnote text-red-text">{state.error}</span>}
      <Button type="submit" variant="secondary" size="sm" loading={pending}>
        {pending ? c.invitations.list.revokePending : c.invitations.list.revoke}
      </Button>
    </form>
  );
}
