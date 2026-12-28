'use client';

import { taxpayerTypeCopy, type TaxpayerType } from '@transport/shared';
import { useActionState, useId } from 'react';

import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { setCompanyTaxpayerTypeAction } from '@/lib/verification/taxpayer-type';

const t = taxpayerTypeCopy;

/**
 * "Cambiar" next to the person type in the admin's detail of a company (X4):
 * sets the other type after a confirmation that says which documents start
 * and stop being asked. A moral without a legal representative asks for one
 * first, as registration does.
 */
export function TaxpayerTypeForm({
  companyId,
  to,
  toLabel,
  added,
  removed,
  needsRepresentative,
}: {
  companyId: string;
  /** The other type: the only one it can be changed to. */
  to: TaxpayerType;
  toLabel: string;
  added: readonly string[];
  removed: readonly string[];
  needsRepresentative: boolean;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(setCompanyTaxpayerTypeAction, {});
  const fieldError = state.fieldErrors?.legalRepresentativeName;
  return (
    <div className="mt-1 space-y-2">
      <Disclosure
        summary={t.change}
        look="inline"
        tone="accent"
        open={Boolean(state.error || fieldError)}
      >
        <form action={action} className="mt-2 space-y-3" noValidate>
          <input type="hidden" name="companyId" value={companyId} />
          <input type="hidden" name="taxpayerType" value={to} />
          {needsRepresentative && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-representative`} className="block">
                {t.representative}
              </Label>
              <Input
                id={`${id}-representative`}
                name="legalRepresentativeName"
                maxLength={200}
                autoComplete="off"
                defaultValue={state.values?.legalRepresentativeName}
                aria-describedby={`${id}-representative-help`}
                aria-invalid={fieldError ? true : undefined}
              />
              <p id={`${id}-representative-help`} className="text-footnote text-text-dim">
                {fieldError ?? t.representativeHelp}
              </p>
            </div>
          )}
          {state.error && <Notice tone="error">{state.error}</Notice>}
          <ConfirmSubmit
            size="sm"
            loading={pending}
            title={t.confirmTitle}
            confirmLabel={t.confirm}
            description={t.confirmBody(toLabel, added, removed)}
          >
            {t.save}
          </ConfirmSubmit>
        </form>
      </Disclosure>
      {state.message && <Notice tone="success">{state.message}</Notice>}
    </div>
  );
}
