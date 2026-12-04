'use client';

import {
  authCopy,
  BUSINESS_UNIT_NAME_MAX,
  BUSINESS_UNITS_AT_REGISTRATION_MAX,
} from '@transport/shared';
import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ErrorText } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  BUSINESS_UNITS_FIELD,
  businessUnitInitialRows,
  businessUnitRowError,
} from '@/lib/auth/business-units-form';
import type { FormState } from '@/lib/forms';

const c = authCopy.businessUnits;

/**
 * The company's own business units in its fiscal data form (T2, D19-E1):
 * optional, for the Gerente and the hombre-camión, never for a client. One
 * input per unit, added and removed with secondary buttons; the rows left
 * empty are not sent as units, and without any the company keeps its
 * internal unit. Controlled, so the names survive a server error (React
 * resets uncontrolled inputs after an action). "Puedes hacerlo después en Mi
 * Empresa" is its hint.
 */
export function BusinessUnitsField({ state }: { state: FormState }) {
  const id = useId();
  const [rows, setRows] = useState(() =>
    businessUnitInitialRows(state.values).map((value, index) => ({
      key: `initial-${index}`,
      value,
    })),
  );
  const groupError = state.fieldErrors?.[BUSINESS_UNITS_FIELD];
  const canAdd = rows.length < BUSINESS_UNITS_AT_REGISTRATION_MAX;

  return (
    <fieldset className="space-y-3" aria-describedby={`${id}-hint`}>
      <legend className="text-label text-text-dim">{c.label}</legend>
      <p id={`${id}-hint`} className="text-footnote text-text-dim">
        {c.hint}
      </p>
      <ul className="space-y-2">
        {rows.map((row, index) => {
          const error = businessUnitRowError(state.fieldErrors, index);
          const inputId = `${id}-${row.key}`;
          return (
            <li key={row.key} className="space-y-1">
              <div className="flex items-center gap-2">
                <Input
                  id={inputId}
                  name={BUSINESS_UNITS_FIELD}
                  value={row.value}
                  onChange={(event) =>
                    setRows((current) =>
                      current.map((r) =>
                        r.key === row.key ? { ...r, value: event.target.value } : r,
                      ),
                    )
                  }
                  aria-label={c.nameLabel(index + 1)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${inputId}-error` : undefined}
                  placeholder={index === 0 ? c.placeholder : undefined}
                  maxLength={BUSINESS_UNIT_NAME_MAX}
                  autoComplete="off"
                />
                {rows.length > 1 && (
                  <Button
                    type="button"
                    variant="plain"
                    size="sm"
                    aria-label={c.remove(index + 1)}
                    title={c.remove(index + 1)}
                    onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                  >
                    <X aria-hidden className="size-4" />
                  </Button>
                )}
              </div>
              {error && <ErrorText id={`${inputId}-error`}>{error}</ErrorText>}
            </li>
          );
        })}
      </ul>
      {groupError && <ErrorText>{groupError}</ErrorText>}
      {canAdd && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            setRows((current) => [...current, { key: crypto.randomUUID(), value: '' }])
          }
        >
          <Plus aria-hidden className="size-4" />
          {c.add}
        </Button>
      )}
    </fieldset>
  );
}
