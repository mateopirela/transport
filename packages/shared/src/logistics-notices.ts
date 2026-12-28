// Who of Logística hears which notice (L13, docs/plan-logistica.md §2 L13).
// Postgres decides (logistics_notice_perm in 20261231001000_logistics_notifications
// and the policy over notifications); this is the same table for the web and the
// tests, and logistics-notices.test.ts fails if the two drift apart.
import type { NotificationType } from './enums';
import { isLogisticsPermission, type LogisticsPermission } from './logistics-permissions';

/**
 * The permission that opens each notice an employee of Logística can receive.
 * `any` means every active employee (a decision on a request they made). A type
 * that is not here is never an employee's: the principal alone gets it (the
 * margin approvals to decide).
 */
export const LOGISTICS_NOTICE_PERMISSION = {
  brokered_load_requested: 'loads.view',
  brokered_quote_approved: 'loads.view',
  brokered_quote_rejected: 'loads.view',
  // N10: the client changed a load it had sent.
  brokered_load_changed: 'loads.view',
  offer_received: 'loads.view',
  counter_offer_received: 'loads.view',
  offer_accepted: 'loads.view',
  trip_confirmed_logistics: 'trips.view',
  incident_reported: 'trips.view',
  coverage_confirmation_pending: 'trips.coverage',
  verification_pending: 'directory.verify',
  // Z1: a carrier stopped by its ratings, to who can resume it.
  carrier_held_by_rating: 'directory.verify',
  document_expiring: 'directory.view',
  // M1b: the overdue payment, to who sees Finanzas; the quick pay request, to who decides it.
  freight_overdue: 'finance.view',
  quick_pay_requested: 'finance.authorize',
  margin_approval_decided: 'any',
} as const satisfies Partial<Record<NotificationType, LogisticsPermission | 'any'>>;

/** The notices that only the principal receives, whatever permission an employee holds. */
export const LOGISTICS_PRINCIPAL_ONLY_NOTICES = [
  'margin_approval_requested',
] as const satisfies readonly NotificationType[];

/**
 * Whether a notice reaches an account of Logística. The principal gets every
 * one; an employee, only the ones of what their permissions open.
 */
export function logisticsNoticeReaches(
  type: string,
  who: { principal: boolean; active?: boolean; permissions: readonly string[] },
): boolean {
  if (who.principal) return true;
  if (who.active === false) return false;
  if (!Object.hasOwn(LOGISTICS_NOTICE_PERMISSION, type)) return false;
  const needed = LOGISTICS_NOTICE_PERMISSION[type as keyof typeof LOGISTICS_NOTICE_PERMISSION];
  if (needed === 'any') return true;
  // A key of Finanzas opens nothing without finance.view (M1b).
  if (needed.startsWith('finance.') && !who.permissions.includes('finance.view')) return false;
  return isLogisticsPermission(needed) && who.permissions.includes(needed);
}
