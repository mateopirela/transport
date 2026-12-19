import 'server-only';

import { logisticsOwnerCopy, uuidField } from '@transport/shared';

import type { Supabase } from '../viewer';

// Reads and writes of "who is in charge of a load" (L3). The RPC and the table's
// policy decide who may; these only shape the answer.

const c = logisticsOwnerCopy.responsible;

export interface LogisticsAssignee {
  userId: string;
  name: string;
  isPrincipal: boolean;
  active: boolean;
}

/** The principal and the employees a load can be given to (Logística only; null if the caller is not). */
export async function listAssignees(supabase: Supabase): Promise<LogisticsAssignee[] | null> {
  const { data, error } = await supabase.rpc('logistics_assignees');
  if (error || !data) return null;
  return data.map((row) => ({
    userId: row.user_id,
    name: row.full_name?.trim() || (row.is_principal ? c.principal : '—'),
    isPrincipal: row.is_principal,
    active: row.active,
  }));
}

/** Who is in charge of each of these loads: load id → person id (a load with none is absent). */
export async function responsibleByLoad(
  supabase: Supabase,
  loadIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = loadIds.filter((id) => uuidField.safeParse(id).success);
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const { data } = await supabase
    .from('load_responsibles')
    .select('load_id, responsible_id')
    .in('load_id', ids);
  for (const row of data ?? []) map.set(row.load_id, row.responsible_id);
  return map;
}

/** Whether the caller may assign (the principal, or an employee with loads.assign). */
export async function canAssignResponsible(supabase: Supabase): Promise<boolean> {
  const [principal, employee] = await Promise.all([
    supabase.rpc('is_logistics'),
    supabase.rpc('has_logistics_permission', { p_perm: 'loads.assign' }),
  ]);
  return principal.data === true || employee.data === true;
}
