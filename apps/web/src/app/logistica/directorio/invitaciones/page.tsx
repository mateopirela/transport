import {
  companyInvitationState,
  formatDateTime,
  logisticsVerificationCopy,
  type CompanyInvitationState,
} from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  CompanyInviteForm,
  RevokeCompanyInvitationForm,
} from '@/components/logistics/verification-forms';
import { DirectoryNav } from '@/components/logistics/directory-nav';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Pill, type PillTone } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { canInviteToDirectory, canVerifyDirectory, canViewDirectory } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import { listCompanyInvitations } from '@/lib/logistics/verification';
import { paths } from '@/lib/routing';

const c = logisticsVerificationCopy.invitations;

export const metadata: Metadata = { title: c.title };

const STATE_TONE: Record<CompanyInvitationState, PillTone> = {
  pending: 'pending',
  accepted: 'done',
  revoked: 'inactive',
  expired: 'inactive',
};

/**
 * Invitaciones (L9): the links Logística sends to a client or a carrier to
 * register its company (D43). The token only travels once, in the response of
 * the action that creates it; the list never has it. Who may invite is
 * Postgres' (the principal, or `directory.invite` with the second factor).
 */
export default async function LogisticsCompanyInvitationsPage() {
  const { supabase, access } = await logisticsContext(paths.logisticsCompanyInvitations, [
    'directory',
  ]);
  if (!canInviteToDirectory(access)) notFound();
  const result = await listCompanyInvitations(supabase).then(
    (rows) => ({ ok: true as const, rows }),
    () => ({ ok: false as const }),
  );
  const now = new Date();

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <DirectoryNav
        current="invitations"
        canView={canViewDirectory(access)}
        canVerify={canVerifyDirectory(access)}
        canInvite
      />
      <div className="space-y-6">
        <Panel title={c.form.submit}>
          <div className="p-5">
            <CompanyInviteForm />
          </div>
        </Panel>

        <Panel title={c.list.title}>
          {!result.ok ? (
            <div className="p-5">
              <Notice tone="error">{c.loadFailed}</Notice>
            </div>
          ) : result.rows.length === 0 ? (
            <Empty title={c.list.empty} />
          ) : (
            <Table
              cards
              className="border-0"
              headers={[
                c.list.columns.invitee,
                c.list.columns.kind,
                c.list.columns.state,
                c.list.columns.expires,
                c.list.columns.company,
                { label: c.list.revoke, srOnly: true },
              ]}
            >
              {result.rows.map((row) => {
                const state = companyInvitationState(row, now);
                return (
                  <TableRow key={row.id}>
                    <TableCell primary>
                      {row.inviteeName ?? c.list.unnamed}
                      {row.createdByName && (
                        <span className="block text-footnote font-normal text-text-dim">
                          {c.list.columns.by}: {row.createdByName}
                        </span>
                      )}
                    </TableCell>
                    <TableCell label={c.list.columns.kind}>{c.list.kinds[row.kind]}</TableCell>
                    <TableCell label={c.list.columns.state}>
                      <Pill tone={STATE_TONE[state]}>{c.list.states[state]}</Pill>
                    </TableCell>
                    <TableCell
                      label={c.list.columns.expires}
                      className="whitespace-nowrap tabular-nums"
                    >
                      {formatDateTime(row.expiresAt)}
                    </TableCell>
                    <TableCell label={c.list.columns.company}>
                      {row.acceptedCompanyName ?? '—'}
                    </TableCell>
                    <TableCell action>
                      {state === 'pending' && <RevokeCompanyInvitationForm invitationId={row.id} />}
                    </TableCell>
                  </TableRow>
                );
              })}
            </Table>
          )}
        </Panel>
      </div>
    </>
  );
}
