import { logisticsLoadsCopy } from '@transport/shared';

type RpcError = { code?: string | null; message?: string | null } | null | undefined;

const e = logisticsLoadsCopy.cancel.errors;

/** Spanish message for the errors of logistics_cancel_load; database text never reaches the user. */
export function cancelLoadErrorMessage(error: RpcError): string {
  const message = error?.message ?? '';
  switch (error?.code) {
    case '42501':
      return e.notAllowed;
    case 'P0002':
      return e.notFound;
    case '55000':
      return e.notCancellable;
    case '22023':
      if (message.includes('reason is too long')) return e.reasonTooLong;
      if (message.includes('a reason is required')) return e.reasonRequired;
      return e.generic;
    default:
      return e.generic;
  }
}
