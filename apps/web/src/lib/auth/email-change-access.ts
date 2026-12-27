import 'server-only';

import { mayChangeOwnEmail } from '@transport/shared';

import type { ViewerDetails } from '../viewer';
import { webAuthBackend } from './cognito';

/**
 * Whether "Mi cuenta" is offered (Y2): an active employee of a client, with
 * Supabase Auth. With AUTH_BACKEND=cognito the account signs in with Cognito,
 * whose email this change does not touch, so there is no option there.
 */
export function mayChangeEmailHere(viewer: Pick<ViewerDetails, 'client'>): boolean {
  return webAuthBackend() === 'supabase' && mayChangeOwnEmail(viewer.client);
}
