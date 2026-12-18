import { logisticsFinanceCopy } from "@transport/shared";

import { TeamPermissionsForm } from "@/components/logistics/team-permissions-form";
import { requireLogisticsOwner } from "@/lib/logistics/context";
import { getLogisticsTeam } from "@/lib/logistics/team";

export const dynamic = "force-dynamic";

export default async function EquipoPage() {
  // Owner-only: redirects or returns 404 for anyone else.
  await requireLogisticsOwner();

  const copy = logisticsFinanceCopy.equipo;
  const team = await getLogisticsTeam();

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </header>

      {team.length === 0 ? (
        <section className="rounded-lg border border-dashed p-6 text-center">
          <h2 className="text-base font-medium">{copy.emptyTitle}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {copy.emptyDescription}
          </p>
        </section>
      ) : (
        <ul className="space-y-6">
          {team.map((member) => (
            <li key={member.userId} className="rounded-lg border p-4">
              <div className="mb-4">
                <h2 className="text-base font-medium">
                  {member.name ?? member.email}
                </h2>
                {member.name ? (
                  <p className="text-sm text-muted-foreground">
                    {member.email}
                  </p>
                ) : null}
              </div>
              <TeamPermissionsForm
                userId={member.userId}
                memberLabel={member.name ?? member.email}
                initialPermissions={member.permissions}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}