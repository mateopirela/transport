'use server';

import { offersCopy } from '@transport/shared';

import type { FormState } from '../forms';

/**
 * Shippers no longer negotiate with carriers: Logística is the only side that
 * accepts, counters or rejects carrier offers. These shipper-side actions are
 * retired and never reach the database (the RPCs are also revoked for clients
 * in the database). They stay as inert entry points so that any stale form
 * gets a clean "not found" answer instead of an error page.
 */
const retired: FormState = { error: offersCopy.errors.notFound };

/** Retired: a shipper can no longer accept a carrier's offer. */
export async function acceptOffer(_prev: FormState, _formData: FormData): Promise<FormState> {
  return retired;
}

/** Retired: a shipper can no longer counter a carrier's offer. */
export async function counterOffer(_prev: FormState, _formData: FormData): Promise<FormState> {
  return retired;
}

/** Retired: a shipper can no longer reject a carrier's offer. */
export async function rejectOffer(_prev: FormState, _formData: FormData): Promise<FormState> {
  return retired;
}
