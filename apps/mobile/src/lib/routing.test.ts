import { describe, expect, it } from 'vitest';

import { redirectFor, resolveArea, resolveRedirect, type ProfileSnapshot } from './routing';

const profile = (overrides: Partial<ProfileSnapshot>): ProfileSnapshot => ({
  role: 'manager',
  companyId: null,
  companyStatus: null,
  ...overrides,
});

const signedIn = (p: ProfileSnapshot | null, profileError = false) =>
  ({ status: 'signed_in', profile: p, profileError }) as const;

describe('the current terms (I1)', () => {
  it('come first for every account the app serves', () => {
    for (const role of ['manager', 'coordinator', 'operator'] as const) {
      expect(
        resolveArea(
          signedIn(
            profile({ role, companyId: 'c1', companyStatus: 'approved', termsAccepted: false }),
          ),
        ),
      ).toBe('terms');
    }
    expect(resolveArea(signedIn(profile({ role: 'manager', termsAccepted: false })))).toBe('terms');
    expect(redirectFor('terms', ['(carrier)', 'home'])).toBe('/terms');
    expect(redirectFor('terms', ['terms'])).toBeNull();
  });

  it('do not stop an account that accepted them, nor the web roles', () => {
    expect(
      resolveArea(
        signedIn(profile({ companyId: 'c1', companyStatus: 'approved', termsAccepted: true })),
      ),
    ).toBe('carrier');
    expect(resolveArea(signedIn(profile({ role: 'shipper', termsAccepted: false })))).toBe(
      'unsupported',
    );
  });
});

describe('the phone by SMS (W4, D15-E4)', () => {
  it('comes after the terms and before any company, for whoever the app serves', () => {
    for (const role of ['manager', 'coordinator', 'operator'] as const) {
      for (const phoneStep of ['capture', 'confirm'] as const) {
        expect(resolveArea(signedIn(profile({ role, phoneStep })))).toBe('phone');
        expect(
          resolveArea(
            signedIn(profile({ role, companyId: 'c1', companyStatus: 'approved', phoneStep })),
          ),
        ).toBe('phone');
      }
      expect(
        resolveArea(signedIn(profile({ role, phoneStep: 'confirm', termsAccepted: false }))),
      ).toBe('terms');
    }
  });

  it('stops nobody once confirmed or while it is off, nor the web roles', () => {
    const approved = { companyId: 'c1', companyStatus: 'approved' as const };
    expect(resolveArea(signedIn(profile({ ...approved, phoneStep: 'none' })))).toBe('carrier');
    expect(resolveArea(signedIn(profile(approved)))).toBe('carrier');
    for (const role of ['shipper', 'admin', 'logistics', 'logistics_employee'] as const) {
      expect(resolveArea(signedIn(profile({ role, phoneStep: 'confirm' })))).toBe('unsupported');
    }
  });

  it('keeps the person on its screen; only an opened invitation link shows over it', () => {
    expect(redirectFor('phone', ['(carrier)', 'home'])).toBe('/verify-phone');
    expect(redirectFor('phone', ['(operator)', 'trip'])).toBe('/verify-phone');
    expect(redirectFor('phone', ['invitacion'])).toBe('/verify-phone');
    expect(redirectFor('phone', ['verify-phone'])).toBeNull();
    // It keeps its token before going to the phone (invitacion/[token].tsx).
    expect(redirectFor('phone', ['invitacion', '[token]'])).toBeNull();
    expect(redirectFor('join', ['invitacion'])).toBeNull();
    // Confirmed: on to the area.
    expect(redirectFor('carrier', ['verify-phone'])).toBe('/home');
    expect(redirectFor('join', ['verify-phone'])).toBe('/invitacion');
  });
});

describe('resolveArea', () => {
  it('waits for the stored session and the profile', () => {
    expect(resolveArea({ status: 'loading' })).toBe('loading');
    expect(resolveArea(signedIn(null))).toBe('loading');
  });

  it('sends signed-out users to authentication', () => {
    expect(resolveArea({ status: 'signed_out' })).toBe('auth');
  });

  it('reports a profile that could not be loaded', () => {
    expect(resolveArea(signedIn(null, true))).toBe('problem');
  });

  it('asks a manager without a company to register it', () => {
    expect(resolveArea(signedIn(profile({ role: 'manager' })))).toBe('company_setup');
    expect(
      resolveArea(
        signedIn(profile({ role: 'manager', companyId: 'c1', companyStatus: 'pending_review' })),
      ),
    ).toBe('carrier');
  });

  it('opens the carrier area to a coordinator of a company, and the join screen otherwise', () => {
    expect(resolveArea(signedIn(profile({ role: 'coordinator' })))).toBe('join');
    expect(
      resolveArea(
        signedIn(profile({ role: 'coordinator', companyId: 'c1', companyStatus: 'approved' })),
      ),
    ).toBe('carrier');
  });

  it('asks an operator without a carrier to join with an invitation (D15)', () => {
    expect(resolveArea(signedIn(profile({ role: 'operator' })))).toBe('join');
    expect(resolveArea(signedIn(profile({ role: 'operator', companyId: 'c1' })))).toBe('operator');
  });

  it('keeps shippers and admins out of the mobile app (D06)', () => {
    expect(resolveArea(signedIn(profile({ role: 'shipper', companyId: 'c2' })))).toBe(
      'unsupported',
    );
    expect(resolveArea(signedIn(profile({ role: 'admin' })))).toBe('unsupported');
  });
});

describe('each profile in its place (R5, D46)', () => {
  it('sends Logística to "solo web" too (W2, D39-E1), and so its employees (L1)', () => {
    for (const role of ['logistics', 'logistics_employee'] as const) {
      for (const termsAccepted of [true, false]) {
        expect(resolveArea(signedIn(profile({ role, termsAccepted })))).toBe('unsupported');
      }
    }
  });

  it('sends an admin to "solo web" whatever their company or terms', () => {
    for (const overrides of [
      {},
      { termsAccepted: false },
      { companyId: 'c1', companyStatus: 'approved' as const },
    ]) {
      expect(resolveArea(signedIn(profile({ role: 'admin', ...overrides })))).toBe('unsupported');
    }
    expect(redirectFor('unsupported', ['(carrier)', 'home'])).toBe('/unsupported');
    expect(redirectFor('unsupported', ['(operator)', 'trip'])).toBe('/unsupported');
  });

  it('keeps the carrier staff and the operators in their own areas', () => {
    const approved = { companyId: 'c1', companyStatus: 'approved' as const };
    expect(resolveArea(signedIn(profile({ role: 'manager', ...approved })))).toBe('carrier');
    expect(resolveArea(signedIn(profile({ role: 'coordinator', ...approved })))).toBe('carrier');
    expect(resolveArea(signedIn(profile({ role: 'operator', ...approved })))).toBe('operator');
    expect(redirectFor('operator', ['(carrier)', 'home'])).toBe('/trip');
    expect(redirectFor('carrier', ['(operator)', 'trip'])).toBe('/home');
  });
});

describe('redirectFor', () => {
  it('never redirects while loading', () => {
    expect(redirectFor('loading', ['(carrier)', 'home'])).toBeNull();
  });

  it('lets signed-out users use sign-in, sign-up and the invitation screen', () => {
    expect(redirectFor('auth', ['(auth)', 'sign-in'])).toBeNull();
    expect(redirectFor('auth', ['(auth)', 'sign-up'])).toBeNull();
    expect(redirectFor('auth', ['invitacion'])).toBeNull();
    expect(redirectFor('auth', [])).toBe('/sign-in');
  });

  it('keeps signed-out users away from protected areas', () => {
    expect(redirectFor('auth', ['(carrier)', 'home'])).toBe('/sign-in');
    expect(redirectFor('auth', ['(operator)', 'trip'])).toBe('/sign-in');
    expect(redirectFor('auth', ['company'])).toBe('/sign-in');
  });

  it('keeps each role inside its own area', () => {
    expect(redirectFor('carrier', ['(operator)', 'trip'])).toBe('/home');
    expect(redirectFor('carrier', ['(auth)', 'sign-in'])).toBe('/home');
    expect(redirectFor('carrier', ['(carrier)', 'units'])).toBeNull();
    expect(redirectFor('operator', ['(carrier)', 'home'])).toBe('/trip');
    expect(redirectFor('operator', ['(operator)', 'account'])).toBeNull();
    expect(redirectFor('unsupported', ['(carrier)', 'home'])).toBe('/unsupported');
    expect(redirectFor('problem', [])).toBe('/problem');
  });

  it('sends users that must finish onboarding to the right step', () => {
    expect(redirectFor('company_setup', ['(carrier)', 'home'])).toBe('/company');
    expect(redirectFor('company_setup', ['company'])).toBeNull();
    expect(redirectFor('join', ['(operator)', 'trip'])).toBe('/invitacion');
    expect(redirectFor('join', ['invitacion'])).toBeNull();
  });

  it('always allows the e-mail confirmation callback', () => {
    expect(redirectFor('auth', ['auth', 'callback'])).toBeNull();
    expect(redirectFor('carrier', ['auth', 'callback'])).toBeNull();
  });

  it('leaves the kit sample screen alone (it only renders in development)', () => {
    expect(redirectFor('auth', ['dev', 'kit'])).toBeNull();
    expect(redirectFor('operator', ['dev', 'kit'])).toBeNull();
  });
});

describe('redirectFor: shared loads (G7)', () => {
  it('lets the carrier staff and the operators open a load shared with the team', () => {
    for (const area of ['carrier', 'operator'] as const) {
      expect(redirectFor(area, ['shared', 'abc'])).toBeNull();
      expect(redirectFor(area, ['compartido', 'abc'])).toBeNull();
    }
  });

  it('asks everyone else to sign in or finish joining first', () => {
    expect(redirectFor('auth', ['shared', 'abc'])).toBe('/sign-in');
    expect(redirectFor('join', ['compartido', 'abc'])).toBe('/invitacion');
    expect(redirectFor('company_setup', ['shared', 'abc'])).toBe('/company');
    expect(redirectFor('unsupported', ['shared', 'abc'])).toBe('/unsupported');
  });
});

describe('resolveRedirect: a shared load survives sign-in (G7)', () => {
  const token = 'Qm9vay1vZi1zaGFyZS10b2tlbnMtMzItYnl0ZXMtMDA';
  const shared = `/shared/${token}`;

  it('remembers the shared load while signed out and goes back to it after sign-in', () => {
    const opened = resolveRedirect('auth', ['shared', '[token]'], shared, null);
    expect(opened).toEqual({ target: '/sign-in', pending: shared });
    // On the sign-in screen it stays remembered.
    expect(resolveRedirect('auth', ['(auth)', 'sign-in'], '/sign-in', shared)).toEqual({
      target: null,
      pending: shared,
    });
    // Still loading the profile: wait.
    expect(resolveRedirect('loading', ['(auth)', 'sign-in'], '/sign-in', shared)).toEqual({
      target: null,
      pending: shared,
    });
    // Signed in as carrier staff or operator: back to the shared load.
    for (const area of ['carrier', 'operator'] as const) {
      expect(resolveRedirect(area, ['(auth)', 'sign-in'], '/sign-in', shared)).toEqual({
        target: shared,
        pending: shared,
      });
    }
    // Arrived: forgotten.
    expect(resolveRedirect('carrier', ['shared', '[token]'], shared, shared)).toEqual({
      target: null,
      pending: null,
    });
  });

  it('keeps the deep link form too', () => {
    const deep = `/compartido/${token}`;
    expect(resolveRedirect('auth', ['compartido', '[token]'], deep, null).pending).toBe(deep);
  });

  it('waits while the user cannot open it yet and ignores malformed paths', () => {
    expect(resolveRedirect('join', ['(auth)', 'sign-in'], '/sign-in', shared)).toEqual({
      target: '/invitacion',
      pending: shared,
    });
    expect(resolveRedirect('auth', ['shared', '[token]'], '/shared/nope', null)).toEqual({
      target: '/sign-in',
      pending: null,
    });
    expect(resolveRedirect('carrier', ['(carrier)', 'home'], '/home', null)).toEqual({
      target: null,
      pending: null,
    });
  });
});

describe('the trip link of the operator survives sign-in (H2)', () => {
  const token = 'Qm9vay1vZi1zaGFyZS10b2tlbnMtMzItYnl0ZXMtMDA';
  const trip = `/viaje/${token}`;

  it('lets the operators and the carrier staff open it, and asks the rest to sign in', () => {
    expect(redirectFor('operator', ['viaje', '[token]'])).toBeNull();
    expect(redirectFor('carrier', ['viaje', '[token]'])).toBeNull();
    expect(redirectFor('auth', ['viaje', '[token]'])).toBe('/sign-in');
    expect(redirectFor('join', ['viaje', '[token]'])).toBe('/invitacion');
    expect(redirectFor('unsupported', ['viaje', '[token]'])).toBe('/unsupported');
  });

  it('remembers /viaje/<token> while signed out and opens it after the login', () => {
    expect(resolveRedirect('auth', ['viaje', '[token]'], trip, null)).toEqual({
      target: '/sign-in',
      pending: trip,
    });
    expect(resolveRedirect('auth', ['(auth)', 'sign-in'], '/sign-in', trip)).toEqual({
      target: null,
      pending: trip,
    });
    expect(resolveRedirect('operator', ['(auth)', 'sign-in'], '/sign-in', trip)).toEqual({
      target: trip,
      pending: trip,
    });
    expect(resolveRedirect('operator', ['viaje', '[token]'], trip, trip)).toEqual({
      target: null,
      pending: null,
    });
  });

  it('ignores a malformed trip link', () => {
    expect(resolveRedirect('auth', ['viaje', '[token]'], '/viaje/nope', null)).toEqual({
      target: '/sign-in',
      pending: null,
    });
  });
});
