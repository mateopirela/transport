// Who is in charge of a load and what an employee of Logística did (L3,
// docs/plan-logistica.md). Nothing here authorizes anything: Postgres does
// (assign_load_responsible, logistics_employee_activity). These are the closed
// lists and the pure parts the screens use.

/** The kinds of action the history of an employee is filtered by. */
export const LOGISTICS_ACTIVITY_CATEGORIES = [
  'price',
  'offer',
  'document',
  'cancellation',
  'assignment',
  'team',
  'directory',
  'operation',
  'finance',
  'other',
] as const;
export type LogisticsActivityCategory = (typeof LOGISTICS_ACTIVITY_CATEGORIES)[number];

/** A category from an untrusted query parameter; anything else is "all" (null). */
export function parseActivityCategory(value: unknown): LogisticsActivityCategory | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return (LOGISTICS_ACTIVITY_CATEGORIES as readonly unknown[]).includes(raw)
    ? (raw as LogisticsActivityCategory)
    : null;
}

/** What the filter of Cargas can ask for: everything, the loads nobody has, or one person. */
export type ResponsibleFilter = 'all' | 'none' | (string & {});

/** A filter from an untrusted query parameter: "all" unless it is "none" or a uuid. */
export function parseResponsibleFilter(value: unknown): ResponsibleFilter {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === 'none') return 'none';
  if (typeof raw === 'string' && UUID.test(raw)) return raw.toLowerCase();
  return 'all';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Keeps the loads of one person in charge (or the ones nobody has). The map
 * goes from load id to the person in charge; a load missing from it has none.
 */
export function filterByResponsible<T extends { id: string }>(
  rows: readonly T[],
  assignments: ReadonlyMap<string, string>,
  filter: ResponsibleFilter,
): T[] {
  if (filter === 'all') return [...rows];
  return rows.filter((row) => {
    const responsible = assignments.get(row.id);
    return filter === 'none' ? responsible === undefined : responsible === filter;
  });
}

/** One row of the history, as logistics_employee_activity returns it. */
export interface LogisticsActivityEntry {
  id: string;
  occurred_at: string;
  action: 'insert' | 'update' | 'delete';
  table_name: string;
  record_id: string | null;
  category: LogisticsActivityCategory;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
}

/** The tables the history knows by name; any other is shown as "other". */
export const LOGISTICS_ACTIVITY_SUBJECTS = [
  'load_client_prices',
  'loads',
  'offers',
  'negotiations',
  'documents',
  'trips',
  'trip_coverage_confirmations',
  'incidents',
  'companies',
  'load_responsibles',
  'logistics_staff',
  'logistics_permissions',
  'directory_views',
  'carrier_publishing_holds',
  'freight_payments',
  'freight_ledgers',
  'finance_expenses',
  'finance_fixed_costs',
  'finance_budgets',
] as const;
export type LogisticsActivitySubject = (typeof LOGISTICS_ACTIVITY_SUBJECTS)[number];

export function activitySubject(table: string): LogisticsActivitySubject | null {
  return (LOGISTICS_ACTIVITY_SUBJECTS as readonly string[]).includes(table)
    ? (table as LogisticsActivitySubject)
    : null;
}

/** An amount in cents out of a field of the history, or null. */
export function activityCents(data: Record<string, unknown> | null, key: string): number | null {
  const value = data?.[key];
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isSafeInteger(n) ? n : null;
}

const LOAD_TABLES_BY_RECORD = ['loads', 'load_responsibles'] as const;
const LOAD_TABLES_BY_FIELD = ['load_client_prices', 'offers', 'negotiations', 'trips'] as const;

/** The load an entry of the history is about, when it is about one (to link to it). */
export function activityLoadId(
  entry: Pick<LogisticsActivityEntry, 'table_name' | 'record_id' | 'before_data' | 'after_data'>,
): string | null {
  if ((LOAD_TABLES_BY_RECORD as readonly string[]).includes(entry.table_name)) {
    return entry.record_id && UUID.test(entry.record_id) ? entry.record_id : null;
  }
  if ((LOAD_TABLES_BY_FIELD as readonly string[]).includes(entry.table_name)) {
    const value = entry.after_data?.load_id ?? entry.before_data?.load_id;
    return typeof value === 'string' && UUID.test(value) ? value : null;
  }
  return null;
}

/** The first eight characters of an id: enough to tell two records apart on a screen. */
export function shortRef(id: string | null | undefined): string | null {
  return id ? id.slice(0, 8) : null;
}
