import { formatDate, logisticsCopy, uuidField } from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AccessForm, LimitsForm, PermissionsForm } from '@/components/logistics/team-forms';
import { BackLink } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel, panelLink } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { logisticsContext } from '@/lib/logistics/context';
import { listTeam } from '@/lib/logistics/team';
import { logisticsEmployeeActivityPath, logisticsTeamMemberPath, paths } from '@/lib/routing';

const c = logisticsCopy.team;

export const metadata: Metadata = { title: c.title };

/** One employee of the team (L2): permissions, limits and access. Only the principal. */
export default async function LogisticsTeamMemberPage({
  params,
}: PageProps<'/logistica/equipo/[id]'>) {
  const { id } = await params;
  const userId = uuidField.safeParse(id);
  if (!userId.success) notFound();
  const { supabase } = await logisticsContext(logisticsTeamMemberPath(userId.data), ['team']);
  const member = (await listTeam(supabase)).find((row) => row.userId === userId.data);
  if (!member) notFound();
  const name = member.fullName ?? c.members.unnamed;
  const m = c.member;
  return (
    <>
      <BackLink href={paths.logisticsTeam}>{m.back}</BackLink>
      <PageHeader
        title={name}
        description={[member.email, member.phone].filter(Boolean).join(' · ')}
        status={
          <Pill tone={member.active ? 'done' : undefined}>
            {member.active ? c.members.active : c.members.inactive}
          </Pill>
        }
      />
      {!member.active && (
        <Notice tone="info" className="mb-6">
          {m.deactivatedNotice}
        </Notice>
      )}
      <div className="space-y-6">
        <Panel title={m.permissionsTitle}>
          <div className="space-y-4 p-5" data-testid="member-permissions">
            <p className="text-subhead text-text-dim">{m.permissionsDescription}</p>
            {/* Keyed by the access only: deactivating or reactivating clears the set in the database, so the form remounts empty; a save keeps its own confirmation. */}
            <PermissionsForm
              key={String(member.active)}
              userId={member.userId}
              held={member.permissions}
              disabled={!member.active}
            />
          </div>
        </Panel>
        <Panel title={m.limitsTitle}>
          <div className="space-y-4 p-5">
            <p className="text-subhead text-text-dim">{m.limitsDescription}</p>
            <LimitsForm
              userId={member.userId}
              rateChangeLimitCents={member.rateChangeLimitCents}
              minMarginCents={member.minMarginCents}
              disabled={!member.active}
            />
          </div>
        </Panel>
        <Panel
          title={m.statusTitle}
          action={
            <Link href={logisticsEmployeeActivityPath(member.userId)} className={panelLink}>
              {m.activity}
            </Link>
          }
        >
          <div className="space-y-4 p-5">
            <p className="text-subhead text-text-dim">
              {member.deactivatedAt
                ? m.deactivatedOn(formatDate(member.deactivatedAt))
                : m.joined(formatDate(member.createdAt))}
            </p>
            <AccessForm userId={member.userId} name={name} active={member.active} />
          </div>
        </Panel>
      </div>
    </>
  );
}
