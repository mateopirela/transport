import 'server-only';

import { type LogisticsActivityCategory, type LogisticsActivityEntry } from '@transport/shared';

import type { Supabase } from '../viewer';
import { ACTIVITY_PAGE_SIZE, parseCursor, type ActivityCursor } from './activity-cursor';

// The history of an employee of Logística (L3): logistics_employee_activity
// reads audit_log by actor and only the principal passes it. audit_log stays
// closed; the RPC returns a handful of fields and never a whole row.

export type EmployeeActivity =
  | { kind: 'forbidden' }
  | { kind: 'not_found' }
  | { kind: 'error' }
  | {
      kind: 'ok';
      name: string | null;
      entries: LogisticsActivityEntry[];
      next: ActivityCursor | null;
      names: Map<string, string>;
    };

export async function loadEmployeeActivity(
  supabase: Supabase,
  employeeId: string,
  options: { category: LogisticsActivityCategory | null; before?: string },
): Promise<EmployeeActivity> {
  const cursor = parseCursor(options.before);
  const { data, error } = await supabase.rpc('logistics_employee_activity', {
    p_user_id: employeeId,
    p_limit: ACTIVITY_PAGE_SIZE + 1,
    ...(options.category ? { p_category: options.category } : {}),
    ...(cursor ? { p_before_at: cursor.at, p_before_id: cursor.id } : {}),
  });
  if (error) {
    if (error.code === '42501') return { kind: 'forbidden' };
    if (error.code === 'P0002') return { kind: 'not_found' };
    return { kind: 'error' };
  }
  const rows = (data ?? []) as unknown as (Omit<
    LogisticsActivityEntry,
    'before_data' | 'after_data'
  > & {
    before_data: unknown;
    after_data: unknown;
  })[];
  const entries: LogisticsActivityEntry[] = rows.slice(0, ACTIVITY_PAGE_SIZE).map((row) => ({
    ...row,
    before_data: (row.before_data as Record<string, unknown> | null) ?? null,
    after_data: (row.after_data as Record<string, unknown> | null) ?? null,
  }));
  const last = entries.at(-1);
  const next =
    rows.length > ACTIVITY_PAGE_SIZE && last ? { at: last.occurred_at, id: last.id } : null;

  const [team, assignees] = await Promise.all([
    supabase.rpc('logistics_team'),
    supabase.rpc('logistics_assignees'),
  ]);
  const name =
    team.data?.find((member) => member.user_id === employeeId)?.full_name?.trim() || null;
  const names = new Map<string, string>();
  for (const person of assignees.data ?? []) {
    if (person.full_name?.trim()) names.set(person.user_id, person.full_name.trim());
  }
  return { kind: 'ok', name, entries, next, names };
}
