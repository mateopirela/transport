import 'server-only';

import {
  pendingInvitations,
  BUSINESS_UNIT_SELECT,
  type BusinessUnitRow,
  type InvitationSummary,
  managerCompanyCopy,
  type Tables,
  visibleBusinessUnits,
} from '@transport/shared';

import { selectAll } from '../verification/paging';
import type { Supabase } from '../viewer';

// Reads of "Mi empresa" (G4, D19) and of Flota's coordinators (D52). RLS gives
// the Gerente the whole company (business units, coordinators, fleet and
// invitations); every write is a manager RPC in company-actions.ts.

/** The notices of "Mi empresa" after a move or an archive, by their `aviso` value. */
export const COMPANY_FLASH = {
  movido: managerCompanyCopy.fleet.moved,
  'baja-unidad': managerCompanyCopy.fleet.archivedUnit,
  'baja-operador': managerCompanyCopy.fleet.archivedOperator,
} as const;

export type CompanyFlash = keyof typeof COMPANY_FLASH;

/** The notice for an `aviso` search param, if it is one of COMPANY_FLASH. */
export function companyFlashMessage(value: string | string[] | undefined): string | null {
  return typeof value === 'string' && Object.hasOwn(COMPANY_FLASH, value)
    ? COMPANY_FLASH[value as CompanyFlash]
    : null;
}

export interface CompanyCoordinator {
  id: string;
  fullName: string | null;
  phone: string | null;
  unitIds: string[];
}

export type CompanyVehicle = Pick<
  Tables<'vehicles'>,
  'id' | 'plate' | 'fleet_number' | 'kind' | 'business_unit_id' | 'current_operator_id'
>;
export type CompanyOperator = Pick<
  Tables<'operators'>,
  'id' | 'full_name' | 'phone' | 'email' | 'profile_id' | 'business_unit_id'
>;

export interface ManagerCompany {
  /** Every active unit; the internal one (`is_default`) is never named (D19-E1). */
  units: BusinessUnitRow[];
  coordinators: CompanyCoordinator[];
  vehicles: CompanyVehicle[];
  operators: CompanyOperator[];
  invitations: InvitationSummary[];
}

const INVITATION_COLUMNS =
  'id, kind, business_unit_ids, operator_id, invitee_name, expires_at, accepted_at, revoked_at';

/** Everything "Mi empresa" lists: active business units, coordinators, fleet and pending links. */
export async function loadManagerCompany(
  supabase: Supabase,
  companyId: string,
): Promise<ManagerCompany> {
  const now = new Date();
  const [units, coordinators, assignments, vehicles, operators, invitations] = await Promise.all([
    // Paged like the rest: a cut-off list of assignments would be saved
    // back by set_coordinator_units as the full selection.
    selectAll((from, to) =>
      supabase
        .from('business_units')
        .select(BUSINESS_UNIT_SELECT)
        .eq('company_id', companyId)
        .is('archived_at', null)
        .order('name')
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('profiles')
        .select('id, full_name, phone')
        .eq('company_id', companyId)
        .eq('role', 'coordinator')
        .order('full_name')
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('business_unit_coordinators')
        .select('profile_id, business_unit_id')
        .eq('company_id', companyId)
        .order('profile_id')
        .order('business_unit_id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('vehicles')
        .select('id, plate, fleet_number, kind, business_unit_id, current_operator_id')
        .eq('company_id', companyId)
        .is('archived_at', null)
        .order('plate')
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('operators')
        .select('id, full_name, phone, email, profile_id, business_unit_id')
        .eq('company_id', companyId)
        .is('archived_at', null)
        .order('full_name')
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('invitations')
        .select(INVITATION_COLUMNS)
        .eq('company_id', companyId)
        .is('accepted_at', null)
        .is('revoked_at', null)
        .gt('expires_at', now.toISOString())
        .order('expires_at')
        .order('id')
        .range(from, to),
    ),
  ]);
  const unitsOf = new Map<string, string[]>();
  for (const a of assignments) {
    unitsOf.set(a.profile_id, [...(unitsOf.get(a.profile_id) ?? []), a.business_unit_id]);
  }
  return {
    units,
    coordinators: coordinators.map((p) => ({
      id: p.id,
      fullName: p.full_name,
      phone: p.phone,
      unitIds: unitsOf.get(p.id) ?? [],
    })),
    vehicles,
    operators,
    invitations: pendingInvitations(invitations, now),
  };
}

/** The address of the company and its fiscal one, which may fill it (D57). */
export async function loadCompanyAddress(supabase: Supabase, companyId: string) {
  const { data, error } = await supabase
    .from('companies')
    .select(
      'address, fiscal_street, fiscal_exterior_number, fiscal_interior_number, fiscal_neighborhood, fiscal_postal_code, fiscal_municipality, fiscal_state',
    )
    .eq('id', companyId)
    .single();
  if (error) throw new Error(`Company address query failed: ${error.message}`);
  return data;
}

export interface CompanyCoordinators {
  /** The business units a screen may name (never the internal one). */
  units: BusinessUnitRow[];
  coordinators: CompanyCoordinator[];
}

/**
 * Flota → Coordinadores (D52): the coordinators of the company with the
 * business units each one runs. The same rows "Mi empresa" reads (profiles
 * and business_unit_coordinators), which RLS gives only to the Gerente: a
 * Coordinador gets their own profile at most and no assignment of anyone
 * else, so the page never asks for them.
 */
export async function loadCompanyCoordinators(
  supabase: Supabase,
  companyId: string,
): Promise<CompanyCoordinators> {
  const [units, coordinators, assignments] = await Promise.all([
    selectAll((from, to) =>
      supabase
        .from('business_units')
        .select(BUSINESS_UNIT_SELECT)
        .eq('company_id', companyId)
        .is('archived_at', null)
        .order('name')
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('profiles')
        .select('id, full_name, phone')
        .eq('company_id', companyId)
        .eq('role', 'coordinator')
        .order('full_name')
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('business_unit_coordinators')
        .select('profile_id, business_unit_id')
        .eq('company_id', companyId)
        .order('profile_id')
        .order('business_unit_id')
        .range(from, to),
    ),
  ]);
  const unitsOf = new Map<string, string[]>();
  for (const a of assignments) {
    unitsOf.set(a.profile_id, [...(unitsOf.get(a.profile_id) ?? []), a.business_unit_id]);
  }
  return {
    units: visibleBusinessUnits(units),
    coordinators: coordinators.map((p) => ({
      id: p.id,
      fullName: p.full_name,
      phone: p.phone,
      unitIds: unitsOf.get(p.id) ?? [],
    })),
  };
}
