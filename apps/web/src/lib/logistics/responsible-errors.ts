import { logisticsOwnerCopy } from '@transport/shared';

type RpcError = { code?: string | null; message?: string | null } | null | undefined;

const e = logisticsOwnerCopy.responsible.errors;

/** Spanish message for the errors of assign_load_responsible; database text never reaches the user. */
export function assignResponsibleErrorMessage(error: RpcError): string {
  if (error?.code === '42501') return e.notAllowed;
  if (error?.code === 'P0002') return e.loadNotFound;
  if (error?.code === '22023') return e.notOnTeam;
  return e.generic;
}
