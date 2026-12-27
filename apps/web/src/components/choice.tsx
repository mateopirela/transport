'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { Field as FormField, fieldHelpId } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import type { FormState } from '@/lib/forms';

/**
 * A labelled select with its hint and error. React resets a form after every
 * submit, and a reset <select> shows its first option even when it is
 * controlled: the choice is put back after each submission.
 */
export function Choice({
  id,
  name,
  label,
  hint,
  error,
  value,
  defaultValue = '',
  submission,
  onChange,
  children,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  error?: string;
  /** Given when the form follows the choice; else the select keeps it from `defaultValue`. */
  value?: string;
  defaultValue?: string;
  /** What the last submit answered. */
  submission: FormState;
  onChange?: (value: string) => void;
  children: ReactNode;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const [own, setOwn] = useState(defaultValue);
  const current = value ?? own;
  useLayoutEffect(() => {
    if (select.current) select.current.value = current;
  }, [submission, current]);
  return (
    <FormField label={label} htmlFor={id} error={error} hint={hint}>
      <Select
        ref={select}
        id={id}
        name={name}
        value={current}
        onChange={(event) => {
          setOwn(event.target.value);
          onChange?.(event.target.value);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? fieldHelpId(id) : undefined}
      >
        {children}
      </Select>
    </FormField>
  );
}
