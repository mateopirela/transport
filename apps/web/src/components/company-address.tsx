'use client';

import {
  addressFromFiscal,
  COMPANY_ADDRESS_MAX,
  companyAddressCopy,
  type FiscalAddressParts,
} from '@transport/shared';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ErrorText, Field, fieldHelpId } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import type { FormState } from '@/lib/forms';

const c = companyAddressCopy;
const ID = 'field-address';

/** The fiscal address typed in the same form (the registration forms). */
function fiscalOf(form: HTMLFormElement | null): FiscalAddressParts {
  const data = form ? new FormData(form) : new FormData();
  return Object.fromEntries(
    [...data].filter(([name, value]) => name.startsWith('fiscal') && typeof value === 'string'),
  ) as FiscalAddressParts;
}

/**
 * Where the company operates (D57): free text, with "Igual que el domicilio
 * fiscal" to fill it in one press, from `fiscal` or, without it, from the
 * fiscal fields of the same form.
 */
export function CompanyAddressField({
  state,
  fiscal,
}: {
  state: FormState;
  fiscal?: FiscalAddressParts;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [incomplete, setIncomplete] = useState(false);
  const error = state.fieldErrors?.address;

  function copyFiscal() {
    const field = ref.current;
    if (!field) return;
    const address = addressFromFiscal(fiscal ?? fiscalOf(field.form));
    setIncomplete(address === null);
    if (address === null) return;
    field.value = address;
    field.focus();
  }

  return (
    <div className="space-y-2">
      <Field label={c.label} htmlFor={ID} error={error} hint={c.hint}>
        <Textarea
          ref={ref}
          id={ID}
          name="address"
          rows={2}
          maxLength={COMPANY_ADDRESS_MAX}
          autoComplete="off"
          placeholder={c.placeholder}
          defaultValue={state.values?.address}
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldHelpId(ID)}
        />
      </Field>
      <Button type="button" variant="secondary" size="sm" onClick={copyFiscal}>
        {c.sameAsFiscal}
      </Button>
      <div aria-live="polite">{incomplete && <ErrorText>{c.fiscalIncomplete}</ErrorText>}</div>
    </div>
  );
}
