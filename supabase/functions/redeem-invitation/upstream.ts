// Errors of the calls redeem-invitation makes (PostgREST and Supabase Auth),
// shared by the two ways of creating the account (handler.ts on Supabase,
// cognito-redeem.ts on AWS).

/** A PostgREST or GoTrue error body, when there is one. */
export interface ApiError {
  status: number;
  code: string | null;
  message: string;
}

export class UpstreamError extends Error {
  constructor(
    readonly api: ApiError,
    readonly call: string,
  ) {
    super(`${call} failed with ${api.status}${api.code ? ` (${api.code})` : ''}`);
    this.name = 'UpstreamError';
  }
}

/** True for the PostgREST error of a link that is unknown, used, revoked or expired. */
export const isInvalidInvitation = (error: unknown) =>
  error instanceof UpstreamError &&
  error.api.code === '22023' &&
  error.api.message.includes('invalid or expired invitation');

/** 32 random bytes in hex: the nonce of a provisioning ticket. */
export function randomNonce(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
