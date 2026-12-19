import {
  isPlatformStaff,
  type PhoneVerificationStep,
  type UserRole,
  type VerificationStatus,
} from '@transport/shared';

// Where a user may be, decided only from the session and their profile. The
// server still enforces everything through RLS; this just keeps the UI on the
// right screens (D06: shippers and the platform's staff use the web app).

export interface ProfileSnapshot {
  role: UserRole;
  companyId: string | null;
  companyStatus: VerificationStatus | null;
  /**
   * False when the account has not accepted the current version of the
   * terms (TERMS_VERSION, I1): the app asks for it before anything else.
   */
  termsAccepted?: boolean;
  /**
   * What the account has to do about its phone before its area (W4, D15-E4);
   * 'none' while the platform does not confirm phones.
   */
  phoneStep?: PhoneVerificationStep;
}

export type SessionSnapshot =
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'signed_in'; profile: ProfileSnapshot | null; profileError: boolean };

export type Area =
  | 'loading'
  | 'auth'
  | 'terms'
  | 'phone'
  | 'company_setup'
  | 'join'
  | 'carrier'
  | 'operator'
  | 'unsupported'
  | 'problem';

export function resolveArea(snapshot: SessionSnapshot): Area {
  if (snapshot.status === 'loading') return 'loading';
  if (snapshot.status === 'signed_out') return 'auth';
  const { profile, profileError } = snapshot;
  if (!profile) return profileError ? 'problem' : 'loading';
  // I1: the current terms first, for every account the app serves.
  if (
    profile.termsAccepted === false &&
    profile.role !== 'shipper' &&
    !isPlatformStaff(profile.role)
  ) {
    return 'terms';
  }
  // D15-E4: then the phone, before registering or joining a company too. The
  // shipper and the platform's staff only get "solo web" here.
  if (
    (profile.phoneStep ?? 'none') !== 'none' &&
    profile.role !== 'shipper' &&
    !isPlatformStaff(profile.role)
  ) {
    return 'phone';
  }

  switch (profile.role) {
    // The Gerente (manager) creates the company; a Coordinador only joins one
    // by invitation (G1b), so without a company they land on the join screen.
    case 'manager':
      return profile.companyId ? 'carrier' : 'company_setup';
    case 'coordinator':
      return profile.companyId ? 'carrier' : 'join';
    case 'operator':
      return profile.companyId ? 'operator' : 'join';
    case 'shipper':
    case 'admin':
    case 'logistics':
    case 'logistics_employee':
      return 'unsupported';
  }
}

/** Top-level route segments each area may show, and where it starts. */
const AREA_ROUTES: Record<
  Exclude<Area, 'loading'>,
  { home: string; segments: readonly string[] }
> = {
  auth: { home: '/sign-in', segments: ['(auth)', 'invitacion'] },
  // A signed-in account that has not accepted the current terms (I1).
  terms: { home: '/terms', segments: ['terms'] },
  // A signed-in account that has to confirm its phone by SMS (W4, D15-E4).
  phone: { home: '/verify-phone', segments: ['verify-phone'] },
  // A coordinator or operator account without a company: only an invitation
  // link (transport://invitacion/<token>) gets them in (G1b, G2).
  join: { home: '/invitacion', segments: ['invitacion'] },
  company_setup: { home: '/company', segments: ['company'] },
  // `shared` is a load shared with the team (G7); `compartido` is its deep
  // link (transport://compartido/<token>), which redirects to `shared`.
  // `viaje` is the trip link the coordinator sends the operator (H2): it
  // takes the operator to their trip and the staff to the trip detail.
  carrier: { home: '/home', segments: ['(carrier)', 'shared', 'compartido', 'viaje'] },
  operator: { home: '/trip', segments: ['(operator)', 'shared', 'compartido', 'viaje'] },
  unsupported: { home: '/unsupported', segments: ['unsupported'] },
  problem: { home: '/problem', segments: ['problem'] },
};

/**
 * Routes reachable in any area: the e-mail confirmation deep link lands on
 * `auth`, and an invitation link may be opened with any session (the screen
 * tells a signed-in user what to do). `dev` holds the kit's sample screen
 * (app/dev/kit.tsx), which only renders in a development build.
 */
const ALWAYS_ALLOWED = new Set(['auth', 'invitacion', 'dev']);

/**
 * The route to replace the current one with, or null to stay. `segments` are
 * expo-router's `useSegments()` (e.g. `['(carrier)', 'home']`, `[]` for `/`).
 */
export function redirectFor(area: Area, segments: readonly string[]): string | null {
  if (area === 'loading') return null;
  const first = segments[0];
  // The screen to paste an invitation link waits for the phone (accepting one
  // needs it confirmed); an opened link keeps its token first (invitacion/[token]).
  const waitsForPhone = area === 'phone' && first === 'invitacion' && segments.length === 1;
  if (first !== undefined && ALWAYS_ALLOWED.has(first) && !waitsForPhone) return null;
  const { home, segments: allowed } = AREA_ROUTES[area];
  return first !== undefined && allowed.includes(first) ? null : home;
}

/**
 * Paths of a link that needs a session: a load shared with the team (G7),
 * `/shared/<token>` or its deep link `/compartido/<token>`, and the trip link
 * of the operator (H2), `/viaje/<token>`.
 */
const SHARED_PATH = /^\/(?:shared|compartido|viaje)\/[A-Za-z0-9_-]{43}$/u;

/**
 * Like `redirectFor`, but a shared-load or trip link opened while signed out (or
 * before the profile loads) survives the trip through sign-in: the guard
 * remembers its path in `pending` and, once the user is in an area that may
 * open it, goes there instead of the area's home; it forgets it on arrival. Returns the route to
 * replace the current one with (or null) and the path to keep remembering.
 */
export function resolveRedirect(
  area: Area,
  segments: readonly string[],
  pathname: string,
  pending: string | null,
): { target: string | null; pending: string | null } {
  const target = redirectFor(area, segments);
  if (SHARED_PATH.test(pathname)) {
    // Already on it and allowed: nothing to remember. Otherwise keep it.
    return target === null ? { target, pending: null } : { target, pending: pathname };
  }
  if (area === 'loading') return { target, pending };
  // Kept until the shared screen is reached (the first branch clears it).
  if (pending !== null && redirectFor(area, ['shared']) === null) {
    return { target: pending, pending };
  }
  return { target, pending };
}
