import { emailChangeCopy, formatTime, pendingEmailChange } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { EmailChangeCodeForm, EmailChangeForm } from '@/components/client/email-change-forms';
import { Disclosure } from '@/components/ui/disclosure';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { mayChangeEmailHere } from '@/lib/auth/email-change-access';
import { shipperContext } from '@/lib/loads/queries';
import { paths } from '@/lib/routing';

const c = emailChangeCopy;

export const metadata: Metadata = { title: c.title };

/**
 * Mi cuenta (Y2): an employee of a client sees the email they sign in with and
 * changes it. The current address is Auth's; the pending one is what the
 * person asked for, shown the same whether or not it has an account (Y2-D3).
 */
export default async function ClientAccountPage({ searchParams }: PageProps<'/cliente/cuenta'>) {
  const { supabase, viewer } = await shipperContext(paths.shipperAccount);
  if (!mayChangeEmailHere(viewer)) redirect(paths.shipper);
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email;
  if (!email) notFound();
  const pending = pendingEmailChange(data.user?.user_metadata, email, new Date().getTime());
  const { cambio } = await searchParams;

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <div className="max-w-2xl space-y-6">
        {cambio === 'listo' && !pending && <Notice tone="success">{c.changed(email)}</Notice>}
        <Panel title={c.account}>
          <dl className="divide-y divide-separator">
            {[
              [c.name, viewer.fullName ?? c.unnamed],
              [c.email, email],
            ].map(([label, value]) => (
              <div key={label} className="space-y-0.5 px-5 py-3">
                <dt className="text-footnote text-text-dim">{label}</dt>
                <dd className="break-all text-subhead font-semibold text-text">{value}</dd>
              </div>
            ))}
          </dl>
        </Panel>

        {pending && (
          <Panel title={c.request.title}>
            <div
              className="space-y-4 p-5 text-subhead text-text"
              data-testid="email-change-pending"
            >
              <p className="wrap-anywhere">
                {c.request.asked(pending.email, formatTime(pending.at))}
              </p>
              <p className="wrap-anywhere">{c.request.inboxes(email, pending.email)}</p>
              <p className="text-text-dim">{c.request.missing}</p>
              <p className="font-semibold wrap-anywhere">{c.request.still(email)}</p>
              <Disclosure summary={c.codes.summary}>
                <div className="space-y-5">
                  <p className="text-footnote text-text-dim">{c.codes.description}</p>
                  {/* Another request brings other codes. */}
                  <EmailChangeCodeForm
                    key={`current-${pending.at}`}
                    side="current"
                    address={email}
                  />
                  <EmailChangeCodeForm
                    key={`new-${pending.at}`}
                    side="new"
                    address={pending.email}
                  />
                </div>
              </Disclosure>
            </div>
          </Panel>
        )}

        <Panel title={c.changeTitle}>
          <div className="space-y-4 p-5">
            <p className="text-subhead text-text-dim">{c.explanation}</p>
            <EmailChangeForm pendingEmail={pending?.email ?? null} />
            <p className="text-footnote text-text-dim">{c.lostInbox}</p>
          </div>
        </Panel>
      </div>
    </>
  );
}
