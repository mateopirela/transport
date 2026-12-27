import { brokeredCopy, isDirectPublishingClosedError, loadsCopy } from '@transport/shared';

type PostgrestLikeError =
  { code?: string | null; message?: string | null; details?: string | null } | null | undefined;

/**
 * Whether correct_load stopped because the change makes the price fall (N10):
 * nothing was saved, and the client has to say it wants another price.
 */
export function needsNewQuote(error: PostgrestLikeError): boolean {
  return error?.code === '55000' && error.message === 'the change needs a new quote';
}

/**
 * Spanish message for an error of the load RPCs (create_load, update_load, correct_load,
 * publish_load, cancel_load, request_brokered_load, request_brokered_draft,
 * request_urgent_quote, approve_brokered_quote, reject_brokered_quote). They raise SQLSTATE codes with fixed English messages; only known ones are mapped, so database text never reaches the user.
 */
export function loadErrorMessage(error: PostgrestLikeError): string {
  const e = loadsCopy.errors;
  const message = error?.message ?? '';
  switch (error?.code) {
    case '42501':
      if (message.startsWith('company is not approved')) return e.notApproved;
      if (message.startsWith('load not found')) return e.notFound;
      return e.generic;
    case '55000':
      // N-D4: every load goes through Logística.
      if (isDirectPublishingClosedError(error)) return brokeredCopy.errors.directPublishingClosed;
      if (message.startsWith('the load was already sent')) return brokeredCopy.errors.alreadySent;
      // Brokered loads (I6): the price changed under the client, there is no
      // quote to approve, or the client tried to edit one.
      if (message.startsWith('the quote changed')) return brokeredCopy.errors.quoteChanged;
      if (message.startsWith('there is no quote to approve')) return brokeredCopy.errors.noQuote;
      // Q5: asking as urgent for a quote that already came, or that cannot come.
      if (message.startsWith('there is no quote pending'))
        return brokeredCopy.errors.noPendingQuote;
      if (message.startsWith('pickup window already ended')) return e.pickupEnded;
      if (message.startsWith('there is no quote to reject'))
        return brokeredCopy.errors.notRejectable;
      // N10: another correction, or a new price, since the screen was read.
      if (message.startsWith('the load changed since it was read'))
        return brokeredCopy.errors.loadChanged;
      return e.invalidStatus;
    case '22023':
      if (message.includes('reason is too long')) return brokeredCopy.errors.reasonTooLong;
      if (message.includes('pickup window already ended')) return e.pickupEnded;
      if (message.includes('the tolls are part of the price')) return e.tollsOverPrice;
      if (message.includes('dates out of range')) return e.datesOutOfRange;
      return e.invalid;
    default:
      return e.generic;
  }
}
