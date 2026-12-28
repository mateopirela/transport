import 'server-only';

import { MOVEMENTS_PAGE_SIZE, toCents, type FreightPaymentDirection } from '@transport/shared';

import type { PaymentReversal } from '../freight/queries';
import type { Supabase } from '../viewer';

// Reads of "Cobros y pagos" (M1b), one page at a time. Postgres answers only
// who may: `finance.record` for what is still to record, `finance.view` for what
// was recorded.

export interface RecordableRow {
  direction: FreightPaymentDirection;
  tripId: string;
  counterpartyName: string;
  route: string;
  owedCents: number;
  dueOn: string | null;
  deliveredAt: string | null;
  /** The first day a payment of this trip can have. */
  tripCreatedOn: string;
}

export interface Page<T> {
  rows: T[];
  /** Every row there is, whatever the page. */
  total: number;
}

/**
 * The page asked for, or the first one when it came back empty: the total comes
 * with the rows, so a page that no longer exists (others recorded what was on
 * it) would read as "nothing is owed".
 */
export async function pageOrFirst<T>(
  page: number,
  fetchPage: (page: number) => Promise<Page<T>>,
): Promise<Page<T> & { page: number }> {
  const asked = await fetchPage(page);
  if (asked.rows.length > 0 || page === 1) return { ...asked, page };
  return { ...(await fetchPage(1)), page: 1 };
}

const offset = (page: number): number => (page - 1) * MOVEMENTS_PAGE_SIZE;

/** What clients owe and what can be paid to carriers today. */
export async function fetchRecordable(
  supabase: Supabase,
  search: string | undefined,
  page: number,
): Promise<Page<RecordableRow>> {
  const { data, error } = await supabase.rpc('logistics_finance_recordable', {
    ...(search ? { p_search: search } : {}),
    p_limit: MOVEMENTS_PAGE_SIZE,
    p_offset: offset(page),
  });
  if (error) throw new Error(`logistics_finance_recordable failed: ${error.message}`);
  return {
    total: Number(data[0]?.total ?? 0),
    rows: data.map((row) => ({
      direction: row.direction,
      tripId: row.trip_id,
      counterpartyName: row.counterparty_name,
      route: `${row.origin_city} → ${row.destination_city}`,
      owedCents: toCents(row.owed_cents),
      dueOn: row.due_on,
      deliveredAt: row.delivered_at,
      tripCreatedOn: row.trip_created_on,
    })),
  };
}

export interface RecordedRow {
  id: string;
  direction: FreightPaymentDirection;
  counterpartyName: string;
  route: string;
  amountCents: number;
  paidOn: string;
  reference: string;
  note: string | null;
  recordedBy: string | null;
  /** Set when it was recorded by mistake (O1): it counts nowhere. */
  reversal: PaymentReversal | null;
}

/** The payments already recorded, by the admin or by Logística, newest first. */
export async function fetchRecordedPayments(
  supabase: Supabase,
  page: number,
): Promise<Page<RecordedRow>> {
  const { data, error } = await supabase.rpc('logistics_finance_payments', {
    p_limit: MOVEMENTS_PAGE_SIZE,
    p_offset: offset(page),
  });
  if (error) throw new Error(`logistics_finance_payments failed: ${error.message}`);
  return {
    total: Number(data[0]?.total ?? 0),
    rows: data.map((row) => ({
      id: row.payment_id,
      direction: row.direction,
      counterpartyName: row.counterparty_name,
      route: `${row.origin_city} → ${row.destination_city}`,
      amountCents: toCents(row.amount_cents),
      paidOn: row.paid_on,
      reference: row.spei_reference,
      note: row.note,
      recordedBy: row.recorded_by_name,
      reversal: row.reversed_at
        ? { at: row.reversed_at, by: row.reversed_by_name, reason: row.reversal_reason }
        : null,
    })),
  };
}
