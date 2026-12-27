// Which service signs people in (AWS7, docs/plan-aws.md §8): Supabase Auth
// today, Cognito after the cutover. The web reads AUTH_BACKEND and the app
// EXPO_PUBLIC_AUTH_BACKEND; anything but "cognito" keeps Supabase, so a
// missing or mistyped value never moves production users.

export const AUTH_BACKENDS = ['supabase', 'cognito'] as const;
export type AuthBackendName = (typeof AUTH_BACKENDS)[number];

export function resolveAuthBackend(value: string | null | undefined): AuthBackendName {
  return value?.trim().toLowerCase() === 'cognito' ? 'cognito' : 'supabase';
}

/** Public settings of a Cognito app client (no secret: web and app are public clients). */
export interface CognitoSettings {
  readonly region: string;
  readonly clientId: string;
}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/u;
const CLIENT_ID = /^[a-z0-9]{20,128}$/u;

/**
 * The Cognito settings, or null when they are missing or malformed: the
 * apps then show their "not configured" notice instead of calling a wrong
 * host.
 */
export function cognitoSettings(input: {
  region?: string | null;
  clientId?: string | null;
}): CognitoSettings | null {
  const region = input.region?.trim() ?? '';
  const clientId = input.clientId?.trim() ?? '';
  return REGION.test(region) && CLIENT_ID.test(clientId) ? { region, clientId } : null;
}
