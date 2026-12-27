import { emailChangeCopy, emailChangeRedirectOutcome } from '@transport/shared';
import type { Metadata } from 'next';

import { AuthCard } from '@/components/auth-card';
import { EmailChangeLinkForm, EmailChangeResult } from '@/components/client/email-change-forms';

const c = emailChangeCopy.link;

export const metadata: Metadata = { title: c.title, robots: { index: false, follow: false } };

/**
 * /confirmar-correo (Y2): where the links of the two messages of an email
 * change end, on whatever device each inbox is.
 *   * The template of the repo brings the token here and the person confirms
 *     with the button.
 *   * Supabase's default template confirms on Supabase's side and redirects
 *     here with the result in the query. A `code` is not exchanged: the change
 *     is done, and this page signs nobody in.
 */
export default async function ConfirmEmailChangePage({
  searchParams,
}: PageProps<'/confirmar-correo'>) {
  const params = await searchParams;
  const tokenHash = typeof params.token_hash === 'string' ? params.token_hash : null;
  const outcome = emailChangeRedirectOutcome((name) => params[name] !== undefined);
  return (
    <AuthCard title={c.title} description={c.resultDescription}>
      {tokenHash && !outcome ? (
        <EmailChangeLinkForm tokenHash={tokenHash} />
      ) : (
        <EmailChangeResult outcome={outcome ?? 'error'} />
      )}
    </AuthCard>
  );
}
