/**
 * Pure checklist for closing a trip. It returns what is still missing so the UI
 * can show it and the `close_trip` RPC can be checked against the same rules.
 * Keep this logic in sync with supabase/migrations/*_trip_closure.sql.
 */

/** Trip status required before a trip can be closed. */
export const TRIP_CLOSURE_REQUIRED_STATUS = 'delivered';

/** Trip status once the closure has been completed. */
export const TRIP_CLOSURE_CLOSED_STATUS = 'closed';

export const TRIP_CLOSURE_MISSING_CODES = [
  'already_closed',
  'status_not_delivered',
  'evidence_missing',
  'document_missing',
  'document_not_approved',
  'costs_missing',
] as const;

export type TripClosureMissingCode = (typeof TRIP_CLOSURE_MISSING_CODES)[number];

/** Document review states that count as complete for closing purposes. */
export const TRIP_CLOSURE_ACCEPTED_DOCUMENT_STATUSES = ['verified', 'approved'] as const;

export interface TripClosureDocument {
  /** Document type, e.g. insurance, service_order, carta_porte. */
  type: string;
  /** Verification / review status, e.g. pending, verified, approved, rejected. */
  status: string;
}

export interface TripClosureInput {
  /** Current trip status. */
  status: string;
  /** Evidence kinds that must exist before closing (e.g. pickup_photo, delivery_pod). */
  requiredEvidence: readonly string[];
  /** Evidence kinds already uploaded for the trip. */
  providedEvidence: readonly string[];
  /** Document types that must exist and be accepted before closing. */
  requiredDocuments: readonly string[];
  /** Documents already attached to the trip. */
  documents: readonly TripClosureDocument[];
  /** Final trip cost in cents; null/undefined when not yet recorded. */
  finalCostCents: number | null | undefined;
}

export interface TripClosureMissingItem {
  code: TripClosureMissingCode;
  /** Evidence kind or document type the item refers to, when applicable. */
  reference?: string;
}

export interface TripClosureResult {
  canClose: boolean;
  missing: TripClosureMissingItem[];
}

function isAcceptedDocumentStatus(status: string): boolean {
  return (TRIP_CLOSURE_ACCEPTED_DOCUMENT_STATUSES as readonly string[]).includes(status);
}

function hasRecordedCost(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function unique(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

/**
 * Evaluates the closure checklist. Returns every missing item (not just the
 * first one) so the user can resolve them all at once.
 */
export function evaluateTripClosure(input: TripClosureInput): TripClosureResult {
  const missing: TripClosureMissingItem[] = [];

  if (input.status === TRIP_CLOSURE_CLOSED_STATUS) {
    return { canClose: false, missing: [{ code: 'already_closed' }] };
  }

  if (input.status !== TRIP_CLOSURE_REQUIRED_STATUS) {
    missing.push({ code: 'status_not_delivered' });
  }

  const provided = new Set(input.providedEvidence);
  for (const kind of unique(input.requiredEvidence)) {
    if (!provided.has(kind)) {
      missing.push({ code: 'evidence_missing', reference: kind });
    }
  }

  for (const type of unique(input.requiredDocuments)) {
    const matching = input.documents.filter((doc) => doc.type === type);
    if (matching.length === 0) {
      missing.push({ code: 'document_missing', reference: type });
    } else if (!matching.some((doc) => isAcceptedDocumentStatus(doc.status))) {
      missing.push({ code: 'document_not_approved', reference: type });
    }
  }

  if (!hasRecordedCost(input.finalCostCents)) {
    missing.push({ code: 'costs_missing' });
  }

  return { canClose: missing.length === 0, missing };
}

/** Convenience helper: true when the trip satisfies every closure requirement. */
export function canCloseTrip(input: TripClosureInput): boolean {
  return evaluateTripClosure(input).canClose;
}