// User roles after G1a (D19): the carrier company's staff are the Gerente
// (manager), who controls the whole company, and the Coordinador
// (coordinator), who operates only their business units. company_type and
// offer_side keep 'carrier': they are the company and the side of a
// negotiation, not the role.
import type { CompanyType, UserRole } from './enums';

/** Roles of a carrier company's staff (Gerente and Coordinador). */
export const CARRIER_STAFF_ROLES = [
  'manager',
  'coordinator',
] as const satisfies readonly UserRole[];
export type CarrierStaffRole = (typeof CARRIER_STAFF_ROLES)[number];

/** True for the Gerente and the Coordinador of a carrier company. */
export function isCarrierStaff(role: UserRole | null | undefined): role is CarrierStaffRole {
  return role === 'manager' || role === 'coordinator';
}

/**
 * True for the platform's own staff: the admin, Logística (D39-E1) and the
 * employees of Logística's team (L1). They have no company, confirm the second
 * factor for everything (D46, L-D7), keep the short web session and are never
 * asked for the terms or their phone. What each one may do is Postgres'
 * (is_admin, is_logistics, has_logistics_permission).
 */
export function isPlatformStaff(
  role: UserRole | null | undefined,
): role is 'admin' | 'logistics' | 'logistics_employee' {
  return role === 'admin' || role === 'logistics' || role === 'logistics_employee';
}

/** True for the principal of Logística (JP) and for the employees of their team. */
export function isLogisticsStaff(
  role: UserRole | null | undefined,
): role is 'logistics' | 'logistics_employee' {
  return role === 'logistics' || role === 'logistics_employee';
}

/** True for the Gerente, who controls the whole carrier company. */
export function isManager(role: UserRole | null | undefined): role is 'manager' {
  return role === 'manager';
}

/**
 * Who sees Cobranza (the carrier's collection: ledger, CFDI to Fulmis, quick
 * pay and their notices): only the Gerente (T1, D53). Postgres enforces it
 * (…_collection_manager_only.sql); the screens use this to hide the section.
 */
export function canSeeCollections(role: UserRole | null | undefined): boolean {
  return role === 'manager';
}

/**
 * The role of a company's staff: shipper for a shipper company, manager for a
 * carrier company. Mirror of public.staff_role_for_company_type.
 */
export function staffRoleForCompanyType(type: CompanyType): 'shipper' | 'manager' {
  return type === 'shipper' ? 'shipper' : 'manager';
}
