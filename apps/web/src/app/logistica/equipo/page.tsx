import { logisticsCopy } from '@transport/shared';

import { ActivityLog } from '@/components/logistics/activity-log';
import { PermissionsForm } from '@/components/logistics/permissions-form';
import { StaffSecurityActions } from '@/components/logistics/staff-security-actions';
import { listLogisticsActivity } from '@/lib/logistics/activity';
import { requireLogisticsFeature } from '@/lib/logistics/context';
import { listLogisticsStaff } from '@/lib/logistics/team';

export const dynamic = 'force-dynamic';

type SearchParams = Record<string, string | string[] | undefined>;

function firstValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

function parsePage(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export default async function EquipoPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // Equipo is exclusive to the JP: the server rejects anyone else.
  await requireLogisticsFeature('team.manage');

  const params = await searchParams;
  const filters = {
    employeeId: firstValue(params.empleado),
    action: firstValue(params.accion),
    tripId: firstValue(params.viaje),
    page: parsePage(firstValue(params.pagina)),
  };

  const [staff, activity] = await Promise.all([
    listLogisticsStaff(),
    listLogisticsActivity(filters),
  ]);

  const copy = logisticsCopy.team;

  return (
    <div className="space-y-10">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
      </header>

      <section aria-labelledby="equipo-empleados" className="space-y-4">
        <h2 id="equipo-empleados" className="text-lg font-medium">
          {copy.sections.employees}
        </h2>

        {staff.length === 0 ? (
          <p className="rounded-md border p-4 text-sm text-muted-foreground">
            {copy.empty}
          </p>
        ) : (
          <ul className="space-y-4">
            {staff.map((member) => (
              <li
                key={member.userId}
                className="space-y-4 rounded-lg border p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{member.fullName}</p>
                    {member.email ? (
                      <p className="text-sm text-muted-foreground">
                        {member.email}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={
                      member.isActive
                        ? 'rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800'
                        : 'rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800'
                    }
                  >
                    {member.isActive
                      ? copy.status.active
                      : copy.status.inactive}
                  </span>
                </div>

                {member.isLead ? (
                  <p className="text-sm text-muted-foreground">
                    {copy.leadNote}
                  </p>
                ) : (
                  <>
                    {member.isActive ? (
                      <PermissionsForm
                        userId={member.userId}
                        initialPermissions={member.permissions}
                      />
                    ) : null}
                    <StaffSecurityActions
                      userId={member.userId}
                      fullName={member.fullName}
                      isActive={member.isActive}
                    />
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="equipo-actividad" className="space-y-4">
        <h2 id="equipo-actividad" className="text-lg font-medium">
          {copy.sections.activity}
        </h2>

        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.employee}
            <select
              name="empleado"
              defaultValue={filters.employeeId ?? ''}
              className="rounded-md border px-2 py-1"
            >
              <option value="">{copy.filters.all}</option>
              {staff.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.fullName}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.action}
            <input
              type="text"
              name="accion"
              defaultValue={filters.action ?? ''}
              className="rounded-md border px-2 py-1"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.trip}
            <input
              type="text"
              name="viaje"
              defaultValue={filters.tripId ?? ''}
              className="rounded-md border px-2 py-1"
            />
          </label>

          <button
            type="submit"
            className="rounded-md border px-3 py-1 text-sm font-medium"
          >
            {copy.filters.apply}
          </button>
        </form>

        <ActivityLog
          entries={activity.entries}
          page={activity.page}
          hasMore={activity.hasMore}
        />
      </section>
    </div>
  );
}