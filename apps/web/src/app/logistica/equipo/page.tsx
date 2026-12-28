import {
  formatDateTime,
  logisticsCopy,
  logisticsMarginCopy,
  ratingsCopy,
  visibleLogisticsTabs,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { MinMarginForm } from '@/components/logistics/margin-forms';
import { HoldPolicyForm } from '@/components/logistics/publishing-hold-form';
import { RevokeInvitationForm, EmployeeInviteForm } from '@/components/logistics/team-forms';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Panel, rowLink } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { logisticsContext } from '@/lib/logistics/context';
import { getMinMarginCents } from '@/lib/logistics/margin';
import { getHoldPolicy } from '@/lib/logistics/publishing-holds';
import { listPendingInvitations, listTeam } from '@/lib/logistics/team';
import { HOLD_POLICY_ANCHOR, logisticsTeamMemberPath, paths } from '@/lib/routing';

const c = logisticsCopy.team;
const margin = logisticsMarginCopy.policy;

export const metadata: Metadata = { title: c.title };

/**
 * Equipo (L2, L-D1): only the principal. He invites employees with a link,
 * sees who is on the team and opens each one to give permissions or take
 * them away. Everything it reads and writes is an RPC of L1 that checks the
 * caller in Postgres.
 */
export default async function LogisticsTeamPage() {
  const { supabase } = await logisticsContext(paths.logisticsTeam, ['team']);
  const [team, pending, minMarginCents, holdPolicy] = await Promise.all([
    listTeam(supabase),
    listPendingInvitations(supabase),
    getMinMarginCents(supabase),
    getHoldPolicy(supabase),
  ]);
  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <div className="space-y-6">
        <Panel title={c.invite.title}>
          <div className="space-y-4 p-5">
            <p className="text-subhead text-text-dim">{c.invite.description}</p>
            <div className="max-w-xl">
              <EmployeeInviteForm />
            </div>
          </div>
        </Panel>

        {minMarginCents !== null && (
          <Panel title={margin.title}>
            <MinMarginForm minMarginCents={minMarginCents} />
          </Panel>
        )}

        {holdPolicy && (
          <div id={HOLD_POLICY_ANCHOR} className="scroll-mt-24">
            <Panel title={ratingsCopy.hold.policy.title}>
              <HoldPolicyForm policy={holdPolicy} />
            </Panel>
          </div>
        )}

        {pending.length > 0 && (
          <Panel title={c.pending.title}>
            <ul className="divide-y divide-separator">
              {pending.map((invitation) => (
                <li
                  key={invitation.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                >
                  <div>
                    <p className="text-subhead font-semibold text-text">
                      {invitation.inviteeName ?? c.pending.unnamed}
                    </p>
                    <p className="text-footnote text-text-dim">
                      {c.pending.expires} {formatDateTime(invitation.expiresAt)}
                    </p>
                  </div>
                  <RevokeInvitationForm invitationId={invitation.id} />
                </li>
              ))}
            </ul>
          </Panel>
        )}

        <section aria-labelledby="team-members" className="space-y-3">
          <h2 id="team-members" className="text-headline font-extrabold text-text">
            {c.members.title}
          </h2>
          {team.length === 0 ? (
            <Empty title={c.members.empty} />
          ) : (
            <Table
              cards
              headers={[
                c.members.columns.name,
                c.members.columns.contact,
                c.members.columns.status,
                c.members.columns.permissions,
                { label: c.members.columns.actions, srOnly: true },
              ]}
            >
              {team.map((member) => (
                <TableRow key={member.userId}>
                  <TableCell label={c.members.columns.name}>
                    <Link href={logisticsTeamMemberPath(member.userId)} className={rowLink}>
                      {member.fullName ?? c.members.unnamed}
                    </Link>
                  </TableCell>
                  <TableCell label={c.members.columns.contact}>
                    <span className="block">{member.email}</span>
                    <span className="block text-text-dim">{member.phone}</span>
                  </TableCell>
                  <TableCell label={c.members.columns.status}>
                    <Pill tone={member.active ? 'done' : undefined}>
                      {member.active ? c.members.active : c.members.inactive}
                    </Pill>
                  </TableCell>
                  <TableCell label={c.members.columns.permissions}>
                    {member.permissions.length === 0
                      ? c.members.noPermissions
                      : c.members.tabs(
                          visibleLogisticsTabs({
                            principal: false,
                            permissions: member.permissions,
                          }).map((tab) => logisticsCopy.tabs[tab]),
                        )}
                  </TableCell>
                  <TableCell>
                    <Link href={logisticsTeamMemberPath(member.userId)} className={rowLink}>
                      {c.members.edit}
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </Table>
          )}
        </section>
      </div>
    </>
  );
}
