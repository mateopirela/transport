import {
  CLIENT_PERMISSIONS,
  clientAdminTransferCopy,
  clientPermissionChanges,
  clientTeamCopy,
  clientTeamEventText,
  formatDateTime,
  normalizeClientPermissions,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { InviteEmployeeForm, RevokeInvitationForm } from '@/components/client/team-forms';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';
import { Panel, rowLink } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import {
  listClientInvitations,
  listClientTeam,
  loadClientTeamHistory,
  type ClientMember,
  type ClientTeamEntry,
} from '@/lib/client/team';
import { shipperContext } from '@/lib/loads/queries';
import { encodeCursor } from '@/lib/logistics/activity-cursor';
import { loadPath, paths, shipperTeamMemberPath } from '@/lib/routing';

const c = clientTeamCopy;

export const metadata: Metadata = { title: c.title };

/** "Ver cargas, Publicar cargas", "Todos" or "Sin permisos". */
function permissionsText(perms: readonly string[]): string {
  const held = normalizeClientPermissions(perms);
  if (held.length === 0) return c.members.noPermissions;
  if (held.length === CLIENT_PERMISSIONS.length) return c.members.all;
  return held.map((perm) => c.permissions[perm].label).join(', ');
}

/** What the permissions became, under the line of the history. */
function changesText(entry: ClientTeamEntry): string | null {
  if (!entry.after) return null;
  const { added, removed } = clientPermissionChanges(entry.before, entry.after);
  const labels = (perms: typeof added) => perms.map((p) => c.permissions[p].label).join(', ');
  if (!entry.before) return c.history.given(permissionsText(entry.after));
  const parts = [
    added.length > 0 ? c.history.added(labels(added)) : null,
    removed.length > 0 ? c.history.removed(labels(removed)) : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? `${parts.join('. ')}.` : null;
}

function MemberStatus({ member }: { member: ClientMember }) {
  return (
    <Pill tone={member.active ? 'done' : undefined}>
      {member.active ? c.members.active : c.members.inactive}
    </Pill>
  );
}

/**
 * Equipo (N8): the main administrator of a client, or an employee with
 * `team.manage`, invites employees with a link, opens each one to change what
 * they may do and reads who changed what. Every read and write is Postgres'
 * (client_team, client_team_history and the RPCs of the forms).
 */
export default async function ClientTeamPage({ searchParams }: PageProps<'/cliente/equipo'>) {
  const { supabase, viewer, companyId, can } = await shipperContext(
    paths.shipperTeam,
    'team.manage',
  );
  if (!viewer.client || !viewer.company) notFound();
  const { antes } = await searchParams;
  const before = typeof antes === 'string' ? antes : undefined;
  const [team, pending, history] = await Promise.all([
    listClientTeam(supabase),
    listClientInvitations(supabase, companyId),
    loadClientTeamHistory(supabase, before),
  ]);
  const col = c.members.columns;

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <div className="space-y-6">
        <Panel title={c.invite.title}>
          <div className="max-w-2xl space-y-5 p-5">
            <p className="text-subhead text-text-dim">{c.invite.description}</p>
            <InviteEmployeeForm viewer={viewer.client} companyName={viewer.company.legalName} />
          </div>
        </Panel>

        {pending.length > 0 && (
          <Panel title={c.pending.title}>
            <ul className="divide-y divide-separator">
              {pending.map((invitation) => (
                <li
                  key={invitation.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-subhead font-semibold text-text">
                      {invitation.inviteeName ?? c.members.unnamed}
                    </p>
                    <p className="text-footnote text-text-dim">
                      {c.pending.expires} {formatDateTime(invitation.expiresAt)}
                      {' · '}
                      {permissionsText(invitation.permissions)}
                    </p>
                  </div>
                  {invitation.fromPlatform ? (
                    <span className="text-footnote text-text-dim">
                      {clientAdminTransferCopy.platformInvitation}
                    </span>
                  ) : (
                    <RevokeInvitationForm
                      invitationId={invitation.id}
                      name={invitation.inviteeName ?? c.members.unnamed}
                    />
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        )}

        <section aria-labelledby="team-members" className="space-y-3">
          <h2 id="team-members" className="text-headline font-extrabold text-text">
            {c.members.title}
          </h2>
          <Table cards headers={[col.name, col.email, col.status, col.permissions]}>
            {team.map((member) => (
              <TableRow key={member.userId}>
                <TableCell primary>
                  <Link href={shipperTeamMemberPath(member.userId)} className={rowLink}>
                    {member.fullName ?? c.members.unnamed}
                    {member.userId === viewer.userId && ` ${c.members.you}`}
                  </Link>
                </TableCell>
                <TableCell label={col.email}>{member.email}</TableCell>
                <TableCell label={col.status}>
                  <MemberStatus member={member} />
                </TableCell>
                <TableCell label={col.permissions}>
                  {member.principal ? c.members.principal : permissionsText(member.permissions)}
                </TableCell>
              </TableRow>
            ))}
          </Table>
        </section>

        <section aria-labelledby="team-history" className="space-y-3">
          <h2 id="team-history" className="text-headline font-extrabold text-text">
            {c.history.title}
          </h2>
          <p className="text-subhead text-text-dim">{c.history.description}</p>
          {history.entries.length === 0 ? (
            <Empty title={c.history.empty} />
          ) : (
            <ul className="divide-y divide-separator border bg-cell">
              {history.entries.map((entry) => {
                const text = clientTeamEventText(entry.event, entry);
                const changes = changesText(entry);
                return (
                  <li key={entry.id} className="space-y-0.5 px-5 py-3">
                    <p className="text-subhead font-semibold text-text">
                      {entry.loadId && can('loads.view') ? (
                        <Link href={loadPath(entry.loadId)} className={rowLink}>
                          {text}
                        </Link>
                      ) : (
                        text
                      )}
                    </p>
                    {changes && <p className="text-footnote text-text">{changes}</p>}
                    {entry.reason && (
                      <p className="text-footnote text-text">{c.history.reason(entry.reason)}</p>
                    )}
                    <time className="block text-meta text-text-dim" dateTime={entry.at}>
                      {formatDateTime(entry.at)}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
          {(before || history.next) && (
            <div className="flex flex-wrap gap-2">
              {before && (
                <Link
                  href={paths.shipperTeam}
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  {c.history.newest}
                </Link>
              )}
              {history.next && (
                <Link
                  href={`${paths.shipperTeam}?antes=${encodeURIComponent(encodeCursor(history.next))}#team-history`}
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  {c.history.older}
                </Link>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
