import { brokeredCopy, isDirectPublishingClosedError, loadsCopy } from '@transport/shared';

type PostgrestLikeError =
  { code?: string | null; message?: string | null; details?: string | null } | null | undefined;

/**
 * Spanish message for an error of the load RPCs (create_load, update_load,
 * publish_load, cancel_load, request_brokered_load, request_brokered_draft,
 * approve_brokered_quote, reject_brokered_quote, logistics_send_quote,
 * client_accept_quote, client_reject_quote, logistics_publish_load). They raise
 * SQLSTATE codes with fixed English messages; only known ones are mapped, so
 * database text never reaches the user.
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
      // W2 (D39-E1): every load goes through Logística.
      if (isDirectPublishingClosedError(error)) return brokeredCopy.errors.directPublishingClosed;
      if (message.startsWith('the load was already sent')) return brokeredCopy.errors.alreadySent;
      // Client requirements / Logística quote flow.
      if (message.startsWith('load times cannot be changed')) return e.timesLocked;
      if (message.startsWith('the quote must be accepted')) return e.quoteNotAccepted;
      if (message.startsWith('there is no quote to accept')) return brokeredCopy.errors.noQuote;
      if (message.startsWith('the quote is not pending')) return brokeredCopy.errors.quoteChanged;
      // Brokered loads (I6): the price changed under the client, there is no
      // quote to approve, or the client tried to edit one.
      if (message.startsWith('the quote changed')) return brokeredCopy.errors.quoteChanged;
      if (message.startsWith('there is no quote to approve')) return brokeredCopy.errors.noQuote;
      if (message.startsWith('there is no quote to reject'))
        return brokeredCopy.errors.notRejectable;
      if (message.startsWith('a brokered load')) return brokeredCopy.errors.notEditable;
      return e.invalidStatus;
    case '22023':
      if (message.includes('invalid truck configuration')) return e.invalidTruckConfig;
      if (message.includes('reason is too long')) return brokeredCopy.errors.reasonTooLong;
      if (message.includes('pickup window already ended')) return e.pickupEnded;
      if (message.includes('dates out of range')) return e.datesOutOfRange;
      return e.invalid;
    case '23514':
      // CHECK / catalog trigger on equipment, size and axle combination.
      if (message.includes('truck configuration') || message.includes('loads_equipment'))
        return e.invalidTruckConfig;
      return e.invalid;
    default:
      return e.generic;
  }
}
