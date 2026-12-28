/**
 * The "Flota" tab (T3, D52), its pure part: which of its three sections a
 * link asks for and the business units its lists can be narrowed to. No
 * React Native here, so it is tested on its own (fleet-view.test.ts).
 */

/** The sections of Flota: the trucks, the operators and the coordinators of the company. */
export const FLEET_SECTIONS = ['units', 'operators', 'coordinators'] as const;
export type FleetSection = (typeof FLEET_SECTIONS)[number];

/** How a link names a section (`/fleet?seccion=operadores`), as the app's other Spanish params. */
export const FLEET_SECTION_PARAMS: Readonly<Record<FleetSection, string>> = {
  units: 'unidades',
  operators: 'operadores',
  coordinators: 'coordinadores',
};

/**
 * The section a link asks for; "Unidades" for anything else. Only the
 * Gerente has "Coordinadores" (D52): anyone else lands on "Unidades".
 */
export function fleetSection(param: unknown, isManager: boolean): FleetSection {
  const section = FLEET_SECTIONS.find((s) => FLEET_SECTION_PARAMS[s] === param) ?? 'units';
  return section === 'coordinators' && !isManager ? 'units' : section;
}

/** The sections a person sees, in order. */
export function fleetSectionsFor(isManager: boolean): FleetSection[] {
  return FLEET_SECTIONS.filter((section) => section !== 'coordinators' || isManager);
}

interface InBusinessUnit {
  businessUnitId: string;
  /** Null for the company's internal unit, which is never named (D19-E1). */
  businessUnitName: string | null;
}

export interface BusinessUnitFilter {
  id: string;
  name: string;
}

/**
 * The business units the lists of Flota can be narrowed to: the named ones
 * its rows are in, by name. Fewer than two leaves nothing to choose, so the
 * filter is not shown (a company without business units of its own, or a
 * Coordinador of a single one).
 */
export function businessUnitFilters(rows: readonly InBusinessUnit[]): BusinessUnitFilter[] {
  const names = new Map<string, string>();
  for (const row of rows) {
    if (row.businessUnitName !== null) names.set(row.businessUnitId, row.businessUnitName);
  }
  if (names.size < 2) return [];
  return [...names]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** The filter's value for "every business unit". */
export const ALL_BUSINESS_UNITS = 'all';

/**
 * The rows of the chosen business unit; all of them for "Todas" or for a
 * choice that is no longer among the filters (the unit was archived).
 */
export function inBusinessUnit<T extends InBusinessUnit>(
  rows: readonly T[],
  chosen: string,
  filters: readonly BusinessUnitFilter[],
): T[] {
  if (chosen === ALL_BUSINESS_UNITS || !filters.some((f) => f.id === chosen)) return [...rows];
  return rows.filter((row) => row.businessUnitId === chosen);
}
