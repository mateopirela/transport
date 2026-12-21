import Link from 'next/link';
import { notFound } from 'next/navigation';
import { clientTeamCopy } from '@transport/shared';
import { requireClientPermission } from '@/lib/client/access';
import { getClientTeamMember } from '@/lib/client/team';
import { MemberPermissionsForm, MemberStatusForm } from '@/components/client/team-forms';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ id: string }>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export default async function ClientTeamMemberPage({ params }: PageProps) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();

  const access = await requireClientPermission('manage_team');
  const member = await getClientTeamMember(id);
  if (!member) notFound();

  const copy = clientTeamCopy;
  const isSelf = member.userId === access.member.userId;
  const isActive = member.status === 'active';
  const displayName = member.fullName?.trim() || member.email;
  const joinedAt = formatDate(member.createdAt);
  const deactivatedAt = formatDate(member.deactivatedAt);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <Link href="/cliente/equipo" className="text-sm text-muted-foreground hover:underline">
          {copy.backToTeam}
        </Link>
      </div>

      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{displayName}</h1>
          <span
            className={
              isActive
                ? 'rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800'
                : 'rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-medium text-gray-700'
            }
          >
            {isActive ? copy.statusActive : copy.statusDeactivated}
          </span>
          {member.isPrimaryAdmin ? (
            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
              {copy.primaryAdminBadge}
            </span>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{member.email}</p>
        {joinedAt ? (
          <p className="text-xs text-muted-foreground">
            {copy.memberSince} {joinedAt}
          </p>
        ) : null}
        {!isActive && deactivatedAt ? (
          <p className="text-xs text-muted-foreground">
            {copy.deactivatedOn} {deactivatedAt}
          </p>
        ) : null}
      </header>

      <section className="flex flex-col gap-3 rounded-lg border p-4">
        <div>
          <h2 className="text-lg font-medium">{copy.permissionsTitle}</h2>
          <p className="text-sm text-muted-foreground">{copy.permissionsHint}</p>
        </div>
        {isSelf ? (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900" role="note">
            {copy.cannotEditSelf}
          </p>
        ) : null}
        <MemberPermissionsForm
          memberId={member.id}
          initialPermissions={member.permissions}
          disabled={isSelf || !isActive}
        />
      </section>

      <section className="flex flex-col gap-3 rounded-lg border p-4">
        <div>
          <h2 className="text-lg font-medium">{isActive ? copy.deactivateTitle : copy.reactivateTitle}</h2>
          <p className="text-sm text-muted-foreground">
            {isActive ? copy.deactivateHint : copy.reactivateHint}
          </p>
        </div>
        <MemberStatusForm
          memberId={member.id}
          memberName={displayName}
          active={isActive}
          disabled={isSelf}
        />
      </section>
    </div>
  );
}