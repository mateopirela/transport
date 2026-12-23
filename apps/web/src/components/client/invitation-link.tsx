'use client';

import { clientTeamCopy, formatDateTime } from '@transport/shared';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

const t = clientTeamCopy.invite;

/** The link of an invitation to the team of a client, shown once: copy it or share it. */
export function InvitationLink({
  link,
  expiresAt,
  companyName,
}: {
  link: string;
  expiresAt: string;
  companyName: string;
}) {
  const id = useId();
  const [copied, setCopied] = useState<string | null>(null);

  async function copy() {
    await navigator.clipboard.writeText(link).then(
      () => setCopied(link),
      () => setCopied(null),
    );
  }

  async function share() {
    if (typeof navigator.share !== 'function') return copy();
    await navigator.share({ text: t.shareMessage(companyName, link) }).catch(() => undefined);
  }

  return (
    <div className="space-y-3 border bg-surface-high px-4 py-4">
      <Field
        label={t.linkLabel}
        htmlFor={id}
        hint={`${t.validUntil(formatDateTime(expiresAt))}. ${t.onlyOnce}`}
      >
        <Input
          id={id}
          readOnly
          value={link}
          data-testid="client-invitation-link"
          aria-describedby={fieldHelpId(id)}
          onFocus={(event) => event.currentTarget.select()}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
          {t.copy}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => void share()}>
          {t.share}
        </Button>
        {copied === link && (
          <span className="text-footnote text-text" role="status">
            {t.copied}
          </span>
        )}
      </div>
    </div>
  );
}
