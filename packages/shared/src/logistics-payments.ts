// Pagos por autorizar (M1, docs/plan-cierre-logistica.md): what the principal
// of Logística, and the employees he allows (M1b), read and decide in Finanzas.
// Nothing here authorizes anything: Postgres decides who (logistics_payment_inbox,
// logistics_approve_quick_pay, logistics_reject_quick_pay) and checks every rule
// again (validated CFDI, exposure limit). This only groups, words and maps.
import { logisticsPaymentsCopy } from './copy/logistics-payments';
import {
  isQuickPayInvoiceBlocker,
  parseQuickPayInvoiceBlocker,
  type QuickPayInvoiceBlocker,
  type QuickPayRpcError,
} from './freight/quick-pay';

/** `quick_pay_request` waits for a decision; `scheduled` is authorized and still to be sent. */
export type PaymentInboxKind = 'quick_pay_request' | 'scheduled';

/** One row of logistics_payment_inbox, in cents. */
export interface PaymentInboxRow {
  kind: PaymentInboxKind;
  ledgerId: string;
  tripId: string;
  carrierName: string;
  /** What the carrier receives: its net less the fee, less what it was already paid. */
  amountCents: number;
  feeCents: number | null;
  dueOn: string | null;
  requestedAt: string | null;
  approvedAt: string | null;
  /** Why the request cannot be approved (the carrier's CFDI); null when nothing keeps it back. */
  invoiceBlocker: QuickPayInvoiceBlocker | null;
}

/**
 * A row as logistics_payment_inbox gives it: any kind this build does not know
 * is read as a request (the one that needs a person), and a blocker it does not
 * know still blocks the approval (parseQuickPayInvoiceBlocker).
 */
export function toPaymentInboxRow(row: {
  kind: string;
  ledger_id: string;
  trip_id: string;
  carrier_name: string;
  amount_cents: number | string;
  fee_cents: number | string | null;
  due_on: string | null;
  requested_at: string | null;
  approved_at: string | null;
  carrier_invoice_blocker: string | null;
}): PaymentInboxRow {
  return {
    kind: row.kind === 'scheduled' ? 'scheduled' : 'quick_pay_request',
    ledgerId: row.ledger_id,
    tripId: row.trip_id,
    carrierName: row.carrier_name,
    amountCents: Number(row.amount_cents),
    feeCents: row.fee_cents === null ? null : Number(row.fee_cents),
    dueOn: row.due_on,
    requestedAt: row.requested_at,
    approvedAt: row.approved_at,
    invoiceBlocker: parseQuickPayInvoiceBlocker(row.carrier_invoice_blocker),
  };
}

export interface PaymentInboxGroups {
  requests: PaymentInboxRow[];
  scheduled: PaymentInboxRow[];
}

/** The inbox in its two groups, each in the order Postgres gave it. */
export function groupPaymentInbox(rows: readonly PaymentInboxRow[]): PaymentInboxGroups {
  return {
    requests: rows.filter((row) => row.kind === 'quick_pay_request'),
    scheduled: rows.filter((row) => row.kind === 'scheduled'),
  };
}

/** How many requests wait for a decision: the count of the tile of Inicio. */
export function pendingRequestCount(rows: readonly PaymentInboxRow[]): number {
  return rows.filter((row) => row.kind === 'quick_pay_request').length;
}

/** A request can be approved only when nothing keeps it back; rejecting is always possible. */
export function canApproveRequest(row: PaymentInboxRow): boolean {
  return row.kind === 'quick_pay_request' && row.invoiceBlocker === null;
}

/** The words of why a request cannot be approved, or null when it can. */
export function paymentBlockerText(row: PaymentInboxRow): string | null {
  return row.invoiceBlocker === null ? null : logisticsPaymentsCopy.blockers[row.invoiceBlocker];
}

/** The exposure against its limit: whole percent of the limit used (null: no limit) and whether it is over. */
export function exposureUsage(
  exposureCents: number,
  limitCents: number | null,
): { percent: number | null; over: boolean } {
  if (limitCents === null || limitCents <= 0) return { percent: null, over: false };
  return {
    percent: Math.round((exposureCents / limitCents) * 100),
    over: exposureCents > limitCents,
  };
}

/**
 * The Spanish text of an error of the payment RPCs of Logística
 * (logistics_approve_quick_pay and logistics_reject_quick_pay; 42501 is also
 * the answer of the inbox to anyone else). A refusal (55000) says its reason in
 * its detail: a decided request, the limit, or the CFDI.
 */
export function logisticsPaymentErrorText(error: QuickPayRpcError): string {
  const e = logisticsPaymentsCopy.errors;
  switch (error.code) {
    case '42501':
      return e.notAllowed;
    case '55000':
      if (error.details === 'over_limit') return logisticsPaymentsCopy.approve.overLimit;
      if (error.details === 'not_requested') return e.notRequested;
      return isQuickPayInvoiceBlocker(error.details)
        ? logisticsPaymentsCopy.blockers[error.details]
        : e.generic;
    case '22023':
      return e.reason;
    case 'P0002':
      return e.notRequested;
    default:
      return e.generic;
  }
}

/** Whether an approval was refused only because it goes over the limit (it can be confirmed). */
export function isOverLimitError(error: QuickPayRpcError): boolean {
  return error.code === '55000' && error.details === 'over_limit';
}
