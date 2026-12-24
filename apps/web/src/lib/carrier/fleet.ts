import 'server-only';

import { parseOwnerOperatorGate, uuidField, type Tables } from '@transport/shared';

import { selectAll } from '../verification/paging';
import type { Supabase } from '../viewer';

import {
  ownerProgress,
  summarizeOperators,
  summarizeVehicles,
  type Availability,
  type FleetContext,
  type FleetProgress,
  type OperatorRead,
  type OperatorSummary,
  type PendingInvitation,
  type VehicleRead,
  type VehicleSummary,
} from './fleet-summary';

export type {
  Availability,
  FleetContext,
  FleetProgress,
  OperatorRow,
  OperatorSummary,
  VehicleRow,
  VehicleSummary,
} from './fleet-summary';

// Reads of the carrier's fleet screens (G10b; B18 on the app). Everything
// goes through the user's JWT: RLS limits a Coordinador to the units and
// operators of their business units and the Gerente to the company (G1a),
// and every write happens in fleet-actions.ts (RPCs for availability, plain
// updates of the fleet's own columns, soft deletes).

function check<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error) throw new Error(error.message);
  if (data === null || data === undefined) throw new Error('empty response');
  return data;
}

const REQUIREMENT_COLUMNS =
  'id, code, name, description, owner_type, company_type, taxpayer_type, is_required, optional_for, requires_expiry, sort_order, archived_at';
const DOCUMENT_COLUMNS =
  'id, requirement_id, owner_type, owner_id, status, review_notes, expires_at, created_at, archived_at, file_name, ine_qr_url, csf_qr_url';

/**
 * Loads what the readiness and the document list of every unit and operator
 * need, and (R4, D13) what blocks the hombre-camión's units from his own
 * documents: carrier_owner_operator_gate answers it, since a Coordinador
 * cannot read his operator row by RLS.
 */
export async function loadFleetContext(
  supabase: Supabase,
  companyId: string,
): Promise<FleetContext> {
  const [company, ownerOperator, requirements, documents] = await Promise.all([
    supabase
      .from('companies')
      .select('id, type, rfc, taxpayer_type, legal_name')
      .eq('id', companyId)
      .single(),
    supabase.rpc('carrier_owner_operator_gate'),
    supabase.from('document_requirements').select(REQUIREMENT_COLUMNS).is('archived_at', null),
    selectAll((from, to) =>
      supabase
        .from('documents')
        .select(DOCUMENT_COLUMNS)
        .eq('company_id', companyId)
        .is('archived_at', null)
        .order('id')
        .range(from, to),
    ),
  ]);
  if (ownerOperator.error) throw new Error(ownerOperator.error.message);
  return {
    company: check(company),
    requirements: check(requirements),
    documents,
    ownerOperator: parseOwnerOperatorGate(ownerOperator.data),
  };
}

// ---------------------------------------------------------------------------
// Units (vehicles) and availability
// ---------------------------------------------------------------------------

const VEHICLE_COLUMNS =
  'id, kind, plate, fleet_number, model_year, unit_type, capacity_kg, capacity_m3, features, truck_type, body_type, body_length_ft, double_trailer, axle_configuration, axle_count, has_camera, has_gps, height_cm, width_cm, length_cm, tare_kg, max_gross_kg, business_unit_id, current_operator_id, business_unit:business_units!vehicles_business_unit_fkey(name, is_default)';

/**
 * Units waiting for their release (G5, D20), of one unit or of every unit
 * the viewer runs (RLS of vehicle_release_tasks: the Gerente, or the
 * Coordinador of the unit's business unit). At most one per unit.
 */
async function pendingReleaseIds(supabase: Supabase, vehicleId?: string): Promise<Set<string>> {
  const rows = await selectAll<{ vehicle_id: string }>((from, to) => {
    const query = supabase
      .from('vehicle_release_tasks')
      .select('vehicle_id')
      .eq('status', 'pending')
      .order('id')
      .range(from, to);
    return vehicleId ? query.eq('vehicle_id', vehicleId) : query;
  });
  return new Set(rows.map((r) => r.vehicle_id));
}

/**
 * Active units of the given business units, oldest first, with their current
 * availability and readiness. RLS already limits a Coordinador to their
 * units; the filter applies the picker's selection. Paged past the 1,000-row
 * cap of PostgREST.
 */
export async function listCarrierVehicles(
  supabase: Supabase,
  context: FleetContext,
  businessUnitIds: readonly string[],
): Promise<VehicleSummary[]> {
  if (businessUnitIds.length === 0) return [];
  const [vehicles, availability] = await Promise.all([
    selectAll<VehicleRead>((from, to) =>
      supabase
        .from('vehicles')
        .select(VEHICLE_COLUMNS)
        .eq('company_id', context.company.id)
        .in('business_unit_id', [...businessUnitIds])
        .is('archived_at', null)
        .order('created_at')
        .order('id')
        .range(from, to),
    ),
    selectAll<Availability>((from, to) =>
      supabase
        .from('vehicle_availability')
        .select('vehicle_id, available_from, city, state')
        .eq('company_id', context.company.id)
        .is('archived_at', null)
        .order('id')
        .range(from, to),
    ),
  ]);
  return summarizeVehicles(context, vehicles, availability, await pendingReleaseIds(supabase));
}

/** One active unit of the company with its documents, or null (not found, archived or not visible). */
export async function getCarrierVehicle(
  supabase: Supabase,
  context: FleetContext,
  vehicleId: string,
): Promise<(VehicleSummary & { progress: FleetProgress }) | null> {
  if (!uuidField.safeParse(vehicleId).success) return null;
  const [vehicle, availability] = await Promise.all([
    supabase
      .from('vehicles')
      .select(VEHICLE_COLUMNS)
      .eq('id', vehicleId)
      .eq('company_id', context.company.id)
      .is('archived_at', null)
      .maybeSingle(),
    supabase
      .from('vehicle_availability')
      .select('vehicle_id, available_from, city, state')
      .eq('vehicle_id', vehicleId)
      .is('archived_at', null),
  ]);
  if (vehicle.error) throw new Error(`Vehicle query failed: ${vehicle.error.message}`);
  if (!vehicle.data) return null;
  const [summary] = summarizeVehicles(
    context,
    [vehicle.data],
    check(availability),
    await pendingReleaseIds(supabase, vehicleId),
  );
  if (!summary) return null;
  return { ...summary, progress: ownerProgress(context, { type: 'vehicle', id: summary.id }) };
}

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

const OPERATOR_COLUMNS =
  'id, full_name, email, phone, license_number, license_type, license_expires_on, profile_id, business_unit_id, business_unit:business_units!operators_business_unit_fkey(name, is_default)';

/**
 * Active operators of the given business units, oldest first, with their
 * pending invitation and what their documents block (R4). Paged past the 1,000-row cap of PostgREST.
 */
export async function listCarrierOperators(
  supabase: Supabase,
  context: FleetContext,
  businessUnitIds: readonly string[],
): Promise<OperatorSummary[]> {
  if (businessUnitIds.length === 0) return [];
  const companyId = context.company.id;
  const now = new Date().toISOString();
  const [operators, invitations] = await Promise.all([
    selectAll<OperatorRead>((from, to) =>
      supabase
        .from('operators')
        .select(OPERATOR_COLUMNS)
        .eq('company_id', companyId)
        .in('business_unit_id', [...businessUnitIds])
        .is('archived_at', null)
        .order('created_at')
        .order('id')
        .range(from, to),
    ),
    selectAll<PendingInvitation>((from, to) =>
      supabase
        .from('operator_invitations')
        .select('id, operator_id, expires_at')
        .eq('company_id', companyId)
        .is('accepted_at', null)
        .is('revoked_at', null)
        .gt('expires_at', now)
        .order('id')
        .range(from, to),
    ),
  ]);
  return summarizeOperators(context, operators, invitations);
}

/** One active operator of the company with its documents, or null. */
export async function getCarrierOperator(
  supabase: Supabase,
  context: FleetContext,
  operatorId: string,
): Promise<(OperatorSummary & { progress: FleetProgress }) | null> {
  if (!uuidField.safeParse(operatorId).success) return null;
  const [operator, invitations] = await Promise.all([
    supabase
      .from('operators')
      .select(OPERATOR_COLUMNS)
      .eq('id', operatorId)
      .eq('company_id', context.company.id)
      .is('archived_at', null)
      .maybeSingle(),
    supabase
      .from('operator_invitations')
      .select('id, operator_id, expires_at')
      .eq('operator_id', operatorId)
      .is('accepted_at', null)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString()),
  ]);
  if (operator.error) throw new Error(`Operator query failed: ${operator.error.message}`);
  if (!operator.data) return null;
  const [summary] = summarizeOperators(context, [operator.data], check(invitations));
  if (!summary) return null;
  return { ...summary, progress: ownerProgress(context, { type: 'operator', id: summary.id }) };
}

// ---------------------------------------------------------------------------
// Operator ↔ truck assignment (vehicles.current_operator_id)
// ---------------------------------------------------------------------------

export type AssignableVehicle = Pick<
  Tables<'vehicles'>,
  'id' | 'plate' | 'fleet_number' | 'unit_type' | 'business_unit_id' | 'current_operator_id'
>;

export interface OperatorTruck {
  vehicleId: string;
  plate: string | null;
  fleetNumber: string | null;
}

export interface OperatorTruckAssignments {
  /** Active units of the company the viewer can see (RLS), oldest first. */
  vehicles: AssignableVehicle[];
  /** Operator id → the unit currently assigned to them. */
  byOperator: Record<string, OperatorTruck>;
}

/**
 * The carrier's active units and which operator drives each one. RLS limits a
 * Coordinador to the units of their business units. If several units point to
 * the same operator, the oldest one is shown. Paged past the 1,000-row cap of PostgREST.
 */
export async function loadOperatorTruckAssignments(
  supabase: Supabase,
  companyId: string,
): Promise<OperatorTruckAssignments> {
  const vehicles = await selectAll<AssignableVehicle>((from, to) =>
    supabase
      .from('vehicles')
      .select('id, plate, fleet_number, unit_type, business_unit_id, current_operator_id')
      .eq('company_id', companyId)
      .is('archived_at', null)
      .order('created_at')
      .order('id')
      .range(from, to),
  );
  const byOperator: Record<string, OperatorTruck> = {};
  for (const vehicle of vehicles) {
    const operatorId = vehicle.current_operator_id;
    if (!operatorId || byOperator[operatorId]) continue;
    byOperator[operatorId] = {
      vehicleId: vehicle.id,
      plate: vehicle.plate ?? null,
      fleetNumber: vehicle.fleet_number ?? null,
    };
  }
  return { vehicles, byOperator };
}

// ---------------------------------------------------------------------------
// Usual routes (a company matter: the Gerente and every Coordinador, G1a)
// ---------------------------------------------------------------------------

export type RouteRow = Pick<
  Tables<'carrier_routes'>,
  'id' | 'origin_city' | 'origin_state' | 'destination_city' | 'destination_state' | 'unit_types'
>;

export async function listCarrierRoutes(
  supabase: Supabase,
  companyId: string,
): Promise<RouteRow[]> {
  return check(
    await supabase
      .from('carrier_routes')
      .select('id, origin_city, origin_state, destination_city, destination_state, unit_types')
      .eq('company_id', companyId)
      .is('archived_at', null)
      .order('created_at'),
  );
}
