import 'server-only';

import type { VehicleKind, UnitType } from '@transport/shared';

import type { Supabase } from '../viewer';
import { TRUCKS_PAGE_SIZE, type TruckFilters } from './trucks';

/** A unit the carriers marked as free: what Logística may know of it (L6, matrix §1.2). */
export interface AvailableTruck {
  kind: VehicleKind;
  unitType: UnitType | null;
  capacityKg: number | null;
  city: string;
  state: string;
  availableFrom: string;
  companyName: string;
}

/**
 * One page of the available trucks, with the size of the whole list. The RPC
 * is read-only and returns no plate, operator or id of the unit (Postgres
 * checks that the caller is the principal or has loads.view).
 */
export async function listAvailableTrucks(
  supabase: Supabase,
  filters: TruckFilters,
  page: number,
): Promise<{ rows: AvailableTruck[]; total: number }> {
  const { data, error } = await supabase.rpc('logistics_available_trucks', {
    ...(filters.unitType ? { p_unit_type: filters.unitType } : {}),
    ...(filters.location ? { p_location: filters.location } : {}),
    p_limit: TRUCKS_PAGE_SIZE,
    p_offset: (page - 1) * TRUCKS_PAGE_SIZE,
  });
  if (error) throw new Error(`Available trucks query failed: ${error.message}`);
  const rows = data.map((row) => ({
    kind: row.kind,
    unitType: row.unit_type,
    capacityKg: row.capacity_kg,
    city: row.city,
    state: row.state,
    availableFrom: row.available_from,
    companyName: row.company_name,
  }));
  return { rows, total: rows.length > 0 ? Number(data[0]?.total_count ?? rows.length) : 0 };
}
