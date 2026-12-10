import { adminCopy, onboardingStepsCopy } from '@transport/shared';

import { textLink } from '@/components/page-section';
import { adminDocumentFilePath } from '@/lib/routing';

const c = onboardingStepsCopy.identity;

/** The latest document of one requirement of the operator, with its file type. */
export interface IdentityDocument {
  id: string;
  mimeType: string | null;
}

export type AuthenticitySeverity = 'ok' | 'warning' | 'suspect';

/** One authenticity signal with its copy already resolved by the page. */
export interface AuthenticitySignalView {
  code: string;
  severity: AuthenticitySeverity;
  label: string;
  hint: string;
}

/** The signals of one document (INE or CSF) and its aggregated verdict. */
export interface AuthenticityGroupView {
  key: string;
  title: string;
  verdict: AuthenticitySeverity;
  verdictLabel: string;
  signals: AuthenticitySignalView[];
}

// Theme tokens only (D26-E2): severity is conveyed by dot style and weight,
// not by hard-coded hues, so every theme keeps its approved palette.
const pillClass: Record<AuthenticitySeverity, string> = {
  ok: 'text-text-dim',
  warning: 'text-text',
  suspect: 'border-2 font-semibold text-text',
};

const dotClass: Record<AuthenticitySeverity, string> = {
  ok: 'border border-text-dim',
  warning: 'bg-text-dim',
  suspect: 'bg-text',
};

function Pill({ severity, children }: { severity: AuthenticitySeverity; children: string }) {
  return (
    <span
      data-severity={severity}
      className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-label ${pillClass[severity]}`}
    >
      <span aria-hidden="true" className={`inline-block size-2 rounded-full ${dotClass[severity]}`} />
      {children}
    </span>
  );
}

function AuthenticityGroup({ group }: { group: AuthenticityGroupView }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-subhead text-text">{group.title}</h4>
        <Pill severity={group.verdict}>{group.verdictLabel}</Pill>
      </div>
      <ul className="space-y-1.5">
        {group.signals.map((signal) => (
          <li key={signal.code} className="flex flex-wrap items-start gap-2">
            <Pill severity={signal.severity}>{signal.label}</Pill>
            {signal.severity !== 'ok' && (
              <span className="text-subhead text-text-dim">{signal.hint}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Figure({
  label,
  name,
  document,
}: {
  label: string;
  name: string;
  document: IdentityDocument | null;
}) {
  const href = document ? adminDocumentFilePath(document.id) : '';
  return (
    <figure className="space-y-2">
      <figcaption className="text-label text-text-dim">{label}</figcaption>
      {!document ? (
        <p className="flex aspect-[4/3] items-center justify-center border bg-surface text-subhead text-text-dim">
          {c.missing}
        </p>
      ) : document.mimeType?.startsWith('image/') ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="block">
          {/* A short-lived signed URL behind an admin-only redirect: next/image cannot optimize it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={href}
            alt={c.imageAlt(label, name)}
            className="aspect-[4/3] w-full border bg-surface object-contain"
          />
        </a>
      ) : (
        <p className="space-y-1 border bg-surface p-4 text-subhead text-text-dim">
          <span className="block">{c.notAnImage}</span>
          <a href={href} target="_blank" rel="noopener noreferrer" className={textLink}>
            {adminCopy.document.view}
          </a>
        </p>
      )}
    </figure>
  );
}

/**
 * The operator's selfie next to their official id (D44): the admin compares
 * them by hand before approving; there is no automatic face match. Both
 * images come through the admin-only file route (aal2, R5).
 */
export function IdentityCompare({
  name,
  selfie,
  officialId,
  authenticity,
  authenticityTitle,
  authenticityDisclaimer,
}: {
  name: string;
  selfie: IdentityDocument | null;
  officialId: IdentityDocument | null;
  /**
   * Advisory document checks (INE, CSF); the decision stays manual.
   * The company review page must run the validators and pass their results
   * here, otherwise the authenticity panel is not rendered.
   */
  authenticity?: AuthenticityGroupView[];
  authenticityTitle?: string;
  authenticityDisclaimer?: string;
}) {
  return (
    <section aria-label={c.title} className="space-y-3 border bg-cell p-4">
      <div className="space-y-0.5">
        <h3 className="text-headline text-text">{c.title}</h3>
        <p className="text-subhead text-text-dim">{c.hint}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Figure label={c.selfie} name={name} document={selfie} />
        <Figure label={c.officialId} name={name} document={officialId} />
      </div>
      {authenticity && authenticity.length > 0 && (
        <div className="space-y-3 border-t pt-3">
          {authenticityTitle && <h3 className="text-headline text-text">{authenticityTitle}</h3>}
          {authenticity.map((group) => (
            <AuthenticityGroup key={group.key} group={group} />
          ))}
          {authenticityDisclaimer && (
            <p className="text-subhead text-text-dim">{authenticityDisclaimer}</p>
          )}
        </div>
      )}
    </section>
  );
}
