import {
  canChangeClientMember,
  CLIENT_PERMISSIONS,
  clientAdminTransferCopy,
  clientTeamCopy,
  formatDate,
  uuidField,
} from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { TransferAdministrationForm } from '@/components/client/admin-transfer-forms';
import { AccessForm, PermissionsForm } from '@/components/client/team-forms';
import { BackLink } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { listClientTeam } from '@/lib/client/team';
import { shipperContext } from '@/lib/loads/queries';
import { paths, shipperTeamMemberPath } from '@/lib/routing';

const c = clientTeamCopy;
const m = c.member;
const t = clientAdminTransferCopy;

export const metadata: Metadata = { title: c.title };

/**
 * One person of the client's team (N8): what they may do and their access.
 * The main administrator, the viewer's own account and, for a delegate, whoever
 * administers the team are read-only, as the RPCs refuse them.
 */
export default async function ClientTeamMemberPage({ params }: PageProps<'/cliente/equipo/[id]'>) {
  const { id } = await params;
  const userId = uuidField.safeParse(id);
  if (!userId.success) notFound();
  const { supabase, viewer } = await shipperContext(
    shipperTeamMemberPath(userId.data),
    'team.manage',
  );
  const member = (await listClientTeam(supabase)).find((row) => row.userId === userId.data);
  if (!member || !viewer.client) notFound();
  const name = member.fullName ?? c.members.unnamed;
  const changeable = canChangeClientMember(viewer.client, viewer.userId, member);
  const notice = member.principal
    ? m.principalNotice
    : member.userId === viewer.userId
      ? m.selfNotice
      : !changeable
        ? m.managerNotice
        : !member.active
          ? m.deactivatedNotice
          : null;

  return (
    <>
      <BackLink href={paths.shipperTeam}>{m.back}</BackLink>
      <PageHeader
        title={name}
        description={member.email ?? undefined}
        status={
          <Pill tone={member.active ? 'done' : undefined}>
            {member.active ? c.members.active : c.members.inactive}
          </Pill>
        }
      />
      {notice && (
        <Notice tone="info" className="mb-6">
          {notice}
          {member.principal && member.userId === viewer.userId && ` ${t.selfHint}`}
        </Notice>
      )}
      <div className="space-y-6">
        <Panel title={m.permissionsTitle}>
          <div className="max-w-2xl space-y-4 p-5">
            {changeable && member.active && (
              <p className="text-subhead text-text-dim">{m.permissionsDescription}</p>
            )}
            {/* Keyed by the access: deactivating clears the set, so the form remounts empty. */}
            <PermissionsForm
              key={String(member.active)}
              viewer={viewer.client}
              userId={member.userId}
              held={member.principal ? CLIENT_PERMISSIONS : member.permissions}
              editable={changeable && member.active}
            />
          </div>
        </Panel>
        <Panel title={m.accessTitle}>
          <div className="space-y-4 p-5">
            <p className="text-subhead text-text-dim">
              {member.deactivatedAt
                ? m.deactivatedOn(formatDate(member.deactivatedAt))
                : m.joined(formatDate(member.createdAt))}
            </p>
            {changeable && <AccessForm userId={member.userId} name={name} active={member.active} />}
          </div>
        </Panel>
        {viewer.client.principal && !member.principal && (
          <Panel title={t.transfer.title}>
            <div className="max-w-2xl space-y-4 p-5">
              <p className="text-subhead text-text-dim">
                {member.active ? t.transfer.description(name) : t.transfer.inactive}
              </p>
              {member.active && <TransferAdministrationForm userId={member.userId} name={name} />}
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
