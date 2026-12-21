export interface OfferResponseProps {
  offerId: string;
  /** Formatted amount of the offer. */
  amount: string;
  carrier: string;
  conditions?: string | null;
  primary?: boolean;
  stacked?: boolean;
}

/**
 * Retired: the client no longer accepts, counters or rejects carrier offers.
 * Final flow: Logística offers the load, the carrier bids, Logística
 * negotiates and the coordinator assigns; the client only accepts Logística's
 * quote and follows the trip. Kept as an inert component so any remaining
 * import compiles; it renders nothing and should be removed with its callers.
 */
export function OfferResponse(props: OfferResponseProps): null {
  void props;
  return null;
}
