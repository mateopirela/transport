'use client';

import {
  csfSignals,
  documentSignalsCopy as c,
  ineSignals,
  worstSeverity,
  type DocumentQrKind,
  type DocumentSignal,
  type SignalSeverity,
} from '@transport/shared';
import { useId, useMemo, useState, type ChangeEvent, type ComponentProps } from 'react';

import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Pill, type PillTone } from '@/components/ui/pill';

const TONE: Record<SignalSeverity, PillTone> = { ok: 'done', warning: 'pending', alert: 'problem' };

type IneField = 'claveElector' | 'curp' | 'cic' | 'ocr' | 'validity';
type CsfField = 'rfc' | 'idCif' | 'issuedOn';

const INE_FIELDS: { name: IneField; maxLength: number; placeholder?: string }[] = [
  { name: 'claveElector', maxLength: 24 },
  { name: 'curp', maxLength: 24 },
  { name: 'cic', maxLength: 12 },
  { name: 'ocr', maxLength: 16 },
  { name: 'validity', maxLength: 9, placeholder: c.fields.validityPlaceholder },
];

function SignalList({ signals }: { signals: DocumentSignal[] }) {
  if (signals.length === 0) return <p className="text-footnote text-text-dim">{c.empty}</p>;
  const worst = worstSeverity(signals);
  return (
    <div className="space-y-2" aria-live="polite">
      <p className="text-subhead font-semibold text-text">{c.summary[worst]}</p>
      <ul className="space-y-1.5">
        {signals.map((s) => (
          <li key={s.code} className="flex items-start gap-2 text-subhead text-text">
            <Pill tone={TONE[s.severity]}>{c.severity[s.severity]}</Pill>
            <span className="pt-0.5">{c.reasons[s.code]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Signals that help the admin spot a fake INE or constancia (X1), next to the
 * document: the admin copies the values from the file and sees, as they type,
 * whether their shape and their consistency hold, and for a constancia whether
 * the QR the uploader read matches. Nothing is stored or sent: the checks run
 * here (packages/shared/src/document-authenticity.ts) and approving stays
 * manual (D10-E1).
 */
export function DocumentSignals({
  kind,
  companyRfc,
  qrUrl,
}: {
  kind: DocumentQrKind;
  /** The company's RFC: what the constancia should carry. */
  companyRfc?: string;
  /** The QR saved on a constancia. */
  qrUrl?: string | null;
}) {
  const id = useId();
  const [values, setValues] = useState<Partial<Record<IneField | CsfField, string>>>(
    kind === 'csf' ? { rfc: companyRfc ?? '' } : {},
  );
  const signals = useMemo(
    () => (kind === 'csf' ? csfSignals({ ...values, qrUrl }) : ineSignals(values)),
    [kind, values, qrUrl],
  );
  const set = (name: IneField | CsfField) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    setValues((now) => ({ ...now, [name]: value }));
  };
  const field = (name: IneField | CsfField, props: ComponentProps<'input'>) => (
    <Field key={name} label={c.fields[name]} htmlFor={`${id}-${name}`}>
      <Input
        id={`${id}-${name}`}
        value={values[name] ?? ''}
        onChange={set(name)}
        autoComplete="off"
        spellCheck={false}
        {...props}
      />
    </Field>
  );

  return (
    <details className="border bg-surface" data-testid={`${kind}-signals`}>
      <summary className="cursor-pointer px-4 py-3 text-subhead font-semibold text-text">
        {c.title}
      </summary>
      <div className="space-y-4 border-t px-4 py-4">
        <p className="text-footnote text-text-dim">
          {kind === 'csf' ? c.csfHint : c.ineHint} {c.disclaimer}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {kind === 'csf'
            ? [
                field('rfc', { maxLength: 16, className: 'uppercase' }),
                field('idCif', { maxLength: 14, inputMode: 'numeric' }),
                field('issuedOn', { type: 'date' }),
              ]
            : INE_FIELDS.map(({ name, maxLength, placeholder }) =>
                field(name, {
                  maxLength,
                  placeholder,
                  className: 'uppercase',
                  inputMode: name === 'cic' || name === 'ocr' ? 'numeric' : undefined,
                }),
              )}
        </div>
        <SignalList signals={signals} />
      </div>
    </details>
  );
}
