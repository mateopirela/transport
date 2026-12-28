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
