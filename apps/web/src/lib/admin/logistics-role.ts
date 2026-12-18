// The role of Logística in Admin → Usuarios (W3, D39-E1). Pure: which accounts
// get the button and what an error of admin_set_logistics says. The RPC is
// what decides.
import { waveWWebCopy, type UserRole } from '@transport/shared';

const e = waveWWebCopy.logisticsRole.errors;

/** Roles admin_set_logistics accepts, only without a company. */
const ELIGIBLE: readonly UserRole[] = ['shipper', 'manager', 'coordinator'];

/** What the admin may do with the role of an account: give it, take it, or nothing. */
export function logisticsRoleChange(user: {
  role: UserRole;
  company_id: string | null;
}): 'give' | 'take' | null {
  if (user.role === 'logistics') return 'take';
  return !user.company_id && ELIGIBLE.includes(user.role) ? 'give' : null;
}

/**
 * The `logistics_staff` row that designating a Logística profile creates or
 * updates: the platform admin always designates the primary profile (there is
 * no public signup for the role). The RPC is what writes it.
 */
export function logisticsStaffDesignation(
  profileId: string,
  change: 'give' | 'take',
): { profile_id: string; is_primary: boolean; active: boolean } {
  return change === 'give'
    ? { profile_id: profileId, is_primary: true, active: true }
    : { profile_id: profileId, is_primary: false, active: false };
}

/** Spanish message for an error of admin_set_logistics, by its stable detail. */
export function logisticsRoleErrorMessage(
  error: { details?: string | null } | null | undefined,
): string {
  switch (error?.details) {
    case 'logistics_has_company':
      return e.hasCompany;
    case 'logistics_role_not_allowed':
      return e.notAllowed;
    default:
      return e.generic;
  }
}
