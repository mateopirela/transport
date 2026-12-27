import { logisticsMarginCopy } from '@transport/shared';

type RpcError = { code?: string | null; message?: string | null } | null | undefined;

const e = logisticsMarginCopy.errors;

/**
 * Spanish message for the errors of the principal's answer to a margin request
 * (logistics_decide_margin_approval); database text never reaches the user.
 */
export function decideMarginErrorMessage(error: RpcError): string {
  const message = error?.message ?? '';
  switch (error?.code) {
    case '42501':
      return message.includes('offer not found') ? e.gone : e.notAllowed;
    case 'P0002':
      return e.notFound;
    case '55000':
      if (message.includes('request already answered')) return e.answered;
      return e.gone;
    case '22023':
      return message.includes('note is too long')
        ? logisticsMarginCopy.decide.noteTooLong
        : e.generic;
    default:
      return e.generic;
  }
}

/** Spanish message for set_logistics_min_margin. */
export function setMinMarginErrorMessage(error: RpcError): string {
  const p = logisticsMarginCopy.policy.errors;
  switch (error?.code) {
    case '42501':
      return p.notAllowed;
    case '22023':
      return p.invalid;
    default:
      return p.generic;
  }
}
