import Link from "next/link";

import { clientTeamCopy } from "@transport/shared";

import { InviteEmployeeForm } from "@/components/client/team-forms";
import { requireClientPermission } from "@/lib/client/access";
import { listClientMembers, listPendingClientInvitations } from "@/lib/client/team";

export const dynamic = "force-dynamic";

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateFormatter.format(date);
}

export default async function ClientTeamPage() {
  const access = await requireClientPermission("manage_team");

  const [members, invitations] = await Promise.all([
    listClientMembers(access.companyId),
    listPendingClientInvitations(access.companyId),
  ]);

  const copy = clientTeamCopy;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-4 md:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{copy.title}</h1>
          <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
        </div>
        <Link
          href="/cliente/equipo/actividad"
          className="text-sm font-medium underline underline-offset-4"
        >
          {copy.activity.title}
        </Link>
      </header>

      <section aria-labelledby="team-invite-heading" className="flex flex-col gap-3">
        <h2 id="team-invite-heading" className="text-lg font-medium">
          {copy.invite.cta}
        </h2>
        <InviteEmployeeForm />
      </section>

      <section aria-labelledby="team-members-heading" className="flex flex-col gap-3">
        <h2 id="team-members-heading" className="text-lg font-medium">
          {copy.members.title}
        </h2>
        {members.length === 0 ? (
          <p className="text-sm text-muted-foreground">{copy.members.empty}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {members.map((member) => {
              const isActive = member.status === "active";
              return (
                <li
                  key={member.id}
                  className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">{member.fullName ?? member.email}</span>
                    {member.fullName ? (
                      <span className="text-sm text-muted-foreground">{member.email}</span>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {member.isOwner
                        ? copy.members.roleOwner
                        : copy.members.roleEmployee}
                      {" · "}
                      {member.permissions.length}{" "}
                      {copy.members.permissionsCount}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={
                        isActive
                          ? "rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800"
                          : "rounded-full bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700"
                      }
                    >
                      {isActive ? copy.members.statusActive : copy.members.statusDeactivated}
                    </span>
                    <Link
                      href={`/cliente/equipo/${member.id}`}
                      className="text-sm font-medium underline underline-offset-4"
                    >
                      {copy.members.manage}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="team-invitations-heading" className="flex flex-col gap-3">
        <h2 id="team-invitations-heading" className="text-lg font-medium">
          {copy.invitations.title}
        </h2>
        {invitations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{copy.invitations.empty}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {invitations.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col">
                  <span className="font-medium">{invitation.email}</span>
                  <span className="text-xs text-muted-foreground">
                    {copy.invitations.expiresAt} {formatDate(invitation.expiresAt)}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {copy.invitations.createdAt} {formatDate(invitation.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}