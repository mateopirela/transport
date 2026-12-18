import { redirect } from 'next/navigation';
import { copy } from '@transport/shared';
import { getLogisticsContext } from '@/lib/logistics/context';
import { listActionLog, listLogisticsStaff } from '@/lib/logistics/team';
import {
  DeactivateEmployeeButton,
  EditPermissionsForm,
  InviteEmployeeForm,
} from '@/components/logistics/team-forms';

export const dynamic = 'force-dynamic';

const dateFormatter = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormatter.format(date);
}

export default async function EquipoPage() {
  const ctx = await getLogisticsContext();

  // Only the active primary profile can manage the team.
  if (!ctx || !ctx.is_primary || !ctx.active) {
    redirect('/logistica');
  }

  const t = copy.logistics.team;

  const [staff, log] = await Promise.all([listLogisticsStaff(), listActionLog({ limit: 50 })]);

  const activeStaff = staff.filter((member) => member.active);
  const inactiveStaff = staff.filter((member) => !member.active);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </header>

      <section aria-labelledby="invite-heading" className="space-y-3">
        <h2 id="invite-heading" className="text-lg font-medium">
          {t.inviteTitle}
        </h2>
        <p className="text-sm text-muted-foreground">{t.inviteHint}</p>
        <InviteEmployeeForm />
      </section>

      <section aria-labelledby="active-heading" className="space-y-3">
        <h2 id="active-heading" className="text-lg font-medium">
          {t.activeTitle}
        </h2>
        {activeStaff.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.activeEmpty}</p>
        ) : (
          <ul className="space-y-4">
            {activeStaff.map((member) => (
              <li key={member.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {member.full_name ?? member.email ?? member.id}
                      {member.is_primary ? (
                        <span className="ml-2 rounded bg-muted px-2 py-0.5 text-xs">
                          {t.primaryBadge}
                        </span>
                      ) : null}
                    </p>
                    {member.email ? (
                      <p className="text-sm text-muted-foreground">{member.email}</p>
                    ) : null}
                  </div>
                  {member.is_primary ? null : <DeactivateEmployeeButton staffId={member.id} />}
                </div>
                {member.is_primary ? (
                  <p className="text-sm text-muted-foreground">{t.primaryFixed}</p>
                ) : (
                  <EditPermissionsForm
                    staffId={member.id}
                    permissions={member.permissions}
                    limits={member.limits}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {inactiveStaff.length > 0 ? (
        <section aria-labelledby="inactive-heading" className="space-y-3">
          <h2 id="inactive-heading" className="text-lg font-medium">
            {t.inactiveTitle}
          </h2>
          <ul className="divide-y rounded-lg border">
            {inactiveStaff.map((member) => (
              <li key={member.id} className="flex flex-wrap justify-between gap-2 p-3 text-sm">
                <span>{member.full_name ?? member.email ?? member.id}</span>
                <span className="text-muted-foreground">
                  {t.deactivatedOn} {formatDate(member.deactivated_at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="log-heading" className="space-y-3">
        <h2 id="log-heading" className="text-lg font-medium">
          {t.logTitle}
        </h2>
        {log.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.logEmpty}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.logColumns.date}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.logColumns.actor}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.logColumns.action}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.logColumns.entity}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {log.map((entry) => (
                  <tr key={entry.id}>
                    <td className="whitespace-nowrap px-3 py-2">{formatDate(entry.created_at)}</td>
                    <td className="px-3 py-2">{entry.actor_name ?? entry.actor_id ?? '—'}</td>
                    <td className="px-3 py-2">{entry.action}</td>
                    <td className="px-3 py-2">
                      {entry.entity_type}
                      {entry.entity_id ? ` · ${entry.entity_id.slice(0, 8)}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}