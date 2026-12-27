import { logisticsTripsCopy } from '@transport/shared';

type PostgrestLikeError = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
} | null;

const e = logisticsTripsCopy.errors;
const chat = logisticsTripsCopy.chat.errors;

/**
 * Spanish message for an error of logistics_cancel_trip. The RPC raises
 * SQLSTATE codes with fixed English messages; only known ones are mapped, so
 * database text never reaches the user.
 */
export function cancelLogisticsTripErrorMessage(error: PostgrestLikeError): string {
  const message = error?.message ?? '';
  switch (error?.code) {
    case '42501':
      return message.startsWith('trip not found') ? e.tripNotFound : e.notAllowed;
    case '55000':
      return message.startsWith('cannot cancel a trip in status') ? e.notCancellable : e.generic;
    case '22023':
      return e.reasonRequired;
    default:
      return e.generic;
  }
}

/** Spanish message for an error of logistics_post_trip_message. */
export function postTripMessageErrorMessage(error: PostgrestLikeError): string {
  const message = error?.message ?? '';
  switch (error?.code) {
    case '42501':
      return message.startsWith('trip not found') ? chat.tripNotFound : chat.notAllowed;
    case '55000':
      return error?.details === 'no_open_incident' ? chat.noOpenIncident : chat.generic;
    case '22023':
      return message.includes('too long') ? chat.tooLong : chat.empty;
    case 'PT429':
      return chat.generic;
    default:
      return chat.generic;
  }
}

/** Spanish message for an error of confirm_trip_coverage (N2). */
export function confirmCoverageErrorMessage(error: PostgrestLikeError): string {
  const message = error?.message ?? '';
  switch (error?.code) {
    case '42501':
      return message.startsWith('trip not found')
        ? e.tripNotFound
        : logisticsTripsCopy.coverage.noPermission;
    case '55000':
      return message.startsWith('the policy changed')
        ? logisticsTripsCopy.coverage.errors.changed
        : logisticsTripsCopy.coverage.errors.status;
    default:
      return e.generic;
  }
}
