// Cobros y pagos (M1b): the page arithmetic and the words of the view where
// Logística records what clients paid and what carriers were paid. Postgres
// decides who records and applies the rule (freight_record_payment).
import { logisticsFinanceCopy } from './copy/logistics-finance';
import { freightAdminErrorText, type FreightRpcError } from './freight';

/** Rows of each list of the view. */
export const MOVEMENTS_PAGE_SIZE = 25;

/** How many pages a list has; an empty one has one. */
export function movementsPageCount(total: number): number {
  return Math.max(1, Math.ceil(total / MOVEMENTS_PAGE_SIZE));
}

/** The Spanish text of an error of logistics_record_freight_payment: the admin's, except who may. */
export function logisticsRecordPaymentErrorText(error: FreightRpcError): string {
  return error.code === '42501'
    ? logisticsFinanceCopy.movements.notAllowed
    : freightAdminErrorText(error);
}
