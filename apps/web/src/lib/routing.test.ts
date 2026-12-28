import { describe, expect, it } from 'vitest';

import {
  confirmEmailChangePath,
  carrierDocumentFilePath,
  carrierLoadPath,
  carrierNegotiationPath,
  carrierOperatorPath,
  carrierSharedPath,
  carrierTripPath,
  carrierUnitPath,
  chatAttachmentHref,
  homeFor,
  invitationPath,
  invitationPathFromLink,
  landingFor,
  needsSecondFactor,
  paths,
  resolveRoute,
  safeNextPath,
  secondFactorPath,
  signInCodePath,
  sharedPath,
  tripFileHref,
  type Viewer,
  logisticsTeamMemberPath,
} from './routing';

type SignedIn = NonNullable<Viewer>;

/** An admin whose session passed the second factor (D46). */
const admin: SignedIn = { role: 'admin', company: null, aal: 'aal2' };
/** Logística (W2, D39-E1), with and without the second factor. */
const logistics: SignedIn = { role: 'logistics', company: null, aal: 'aal2' };
const logisticsAal1: SignedIn = { role: 'logistics', company: null, aal: 'aal1' };
const employee: SignedIn = { role: 'logistics_employee', company: null, aal: 'aal2' };
const employeeAal1: SignedIn = { role: 'logistics_employee', company: null, aal: 'aal1' };
/** An admin who only typed the password. */
const adminAal1: SignedIn = { role: 'admin', company: null, aal: 'aal1' };
const approvedShipper: SignedIn = { role: 'shipper', company: { status: 'approved' } };
const pendingShipper: SignedIn = { role: 'shipper', company: { status: 'pending_review' } };
const newShipper: SignedIn = { role: 'shipper', company: null };
const manager: SignedIn = { role: 'manager', company: { status: 'approved' } };
const coordinator: SignedIn = { role: 'coordinator', company: { status: 'approved' } };
const pendingManager: SignedIn = { role: 'manager', company: { status: 'pending_review' } };
const suspendedCoordinator: SignedIn = { role: 'coordinator', company: { status: 'suspended' } };
const newManager: SignedIn = { role: 'manager', company: null };
const operator: SignedIn = { role: 'operator', company: null };

describe('employees of a client (N8)', () => {
  const employee: SignedIn = { ...approvedShipper, client: { active: true } };
  // Postgres hides the company from a deactivated account.
  const disabled: SignedIn = { role: 'shipper', company: null, client: { active: false } };

  it('an active one lands in the client area', () => {
    expect(homeFor(employee)).toBe('/cliente');
    expect(resolveRoute('/cliente/equipo', employee)).toBeNull();
    expect(resolveRoute(paths.disabledAccess, employee)).toBe('/cliente');
  });

  it('a deactivated one only opens the page that says so', () => {
    expect(resolveRoute(paths.disabledAccess, disabled)).toBeNull();
    for (const path of ['/', '/cliente', '/cliente/cargas', '/completar-registro', '/login']) {
      expect(resolveRoute(path, disabled)).toBe('/acceso-desactivado');
    }
  });

  it('a client without a company still registers it', () => {
    expect(homeFor({ ...newShipper, client: null })).toBe('/completar-registro');
  });
});

describe('invitation links (G2)', () => {
  it('are open to everyone, signed in or not', () => {
    const path = invitationPath('a'.repeat(43));
    expect(path).toBe('/invitacion/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(resolveRoute(path, null)).toBeNull();
    expect(resolveRoute(path, manager)).toBeNull();
    expect(resolveRoute(path, { role: 'coordinator', company: null })).toBeNull();
    expect(resolveRoute(path, operator)).toBeNull();
  });

  it('opens the page to paste a link (R1, D43) under the same rule', () => {
    for (const viewer of [null, manager, newShipper, operator, admin]) {
      expect(resolveRoute(paths.invitation, viewer)).toBeNull();
    }
  });

  it('turn a pasted web link, deep link or bare token into its page (R1)', () => {
    const token = 'Ab_-'.repeat(10) + 'xyz';
    const page = `/invitacion/${token}`;
    expect(invitationPathFromLink(`https://transport.mx/invitacion/${token}`)).toBe(page);
    expect(invitationPathFromLink(`  https://transport.mx/invitacion/${token}/?utm=x#y `)).toBe(
      page,
    );
    expect(invitationPathFromLink(`transport://invitacion/${token}`)).toBe(page);
    expect(invitationPathFromLink(token)).toBe(page);
  });

  it('reject what is not an invitation link (R1)', () => {
    for (const input of [
      undefined,
      '',
      'hola',
      'https://transport.mx/invitacion/corto',
      `https://transport.mx/viaje/${'a'.repeat(43)}`,
      `https://transport.mx/invitacion/${'a'.repeat(43)}/../admin`,
    ]) {
      expect(invitationPathFromLink(input)).toBeNull();
    }
  });
});

describe('the current terms (I1)', () => {
  const pending = { ...approvedShipper, termsAccepted: false };

  it('come before any screen for an account that has not accepted them', () => {
    expect(resolveRoute(paths.shipperTrips, pending)).toBe(
      `${paths.acceptTerms}?next=${encodeURIComponent(paths.shipperTrips)}`,
    );
    expect(resolveRoute(paths.home, { ...manager, termsAccepted: false })).toBe(
      `${paths.acceptTerms}?next=%2F`,
    );
    expect(resolveRoute(paths.acceptTerms, pending)).toBeNull();
  });

  it('leave the legal pages, the auth callbacks and the invitation links open', () => {
    for (const path of [
      paths.terms,
      paths.privacy,
      '/auth/confirm',
      invitationPath('a'.repeat(43)),
    ]) {
      expect(resolveRoute(path, pending)).toBeNull();
    }
  });

  it('send an account that already accepted them home from the acceptance page', () => {
    expect(resolveRoute(paths.acceptTerms, { ...approvedShipper, termsAccepted: true })).toBe(
      paths.shipper,
    );
    expect(
      resolveRoute(paths.shipperTrips, { ...approvedShipper, termsAccepted: true }),
    ).toBeNull();
  });

  it('never stop an admin', () => {
    expect(resolveRoute(paths.adminQueue, { ...admin, termsAccepted: false })).toBeNull();
  });
});

describe('the second factor of admins (R5, D46)', () => {
  const others = [
    approvedShipper,
    pendingShipper,
    newShipper,
    manager,
    coordinator,
    pendingManager,
    newManager,
    operator,
  ];

  it('is needed only by an admin without aal2 (a missing level counts as aal1)', () => {
    expect(needsSecondFactor(adminAal1)).toBe(true);
    expect(needsSecondFactor({ role: 'admin', company: null })).toBe(true);
    expect(needsSecondFactor(admin)).toBe(false);
    for (const viewer of others) {
      expect(needsSecondFactor(viewer)).toBe(false);
      expect(needsSecondFactor({ ...viewer, aal: 'aal1' })).toBe(false);
    }
  });

  it('sends an admin in aal1 to /segundo-factor from the panel, remembering the page', () => {
    expect(homeFor(adminAal1)).toBe(paths.secondFactor);
    expect(resolveRoute(paths.home, adminAal1)).toBe(paths.secondFactor);
    expect(resolveRoute(paths.admin, adminAal1)).toBe('/segundo-factor?next=%2Fadmin');
    expect(resolveRoute(paths.adminFreight, adminAal1)).toBe(
      '/segundo-factor?next=%2Fadmin%2Fflete',
    );
    expect(resolveRoute('/admin/empresas/x', { role: 'admin', company: null })).toBe(
      '/segundo-factor?next=%2Fadmin%2Fempresas%2Fx',
    );
  });

  it('keeps an admin in aal1 out of every other signed-in screen', () => {
    for (const path of [paths.shipper, paths.carrier, paths.review, paths.resetPassword]) {
      expect(resolveRoute(path, adminAal1)).toBe(secondFactorPath(path));
    }
    // The sign-in and sign-up screens send them on to the second factor.
    expect(resolveRoute(paths.signIn, adminAal1)).toBe(paths.secondFactor);
    expect(resolveRoute(paths.signUp, adminAal1)).toBe(paths.secondFactor);
  });

  it('leaves the public pages open to an admin in aal1', () => {
    for (const path of [
      paths.terms,
      paths.privacy,
      '/auth/confirm',
      invitationPath('a'.repeat(43)),
    ]) {
      expect(resolveRoute(path, adminAal1)).toBeNull();
    }
  });

  it('opens /segundo-factor only to an admin in aal1', () => {
    expect(resolveRoute(paths.secondFactor, adminAal1)).toBeNull();
    expect(resolveRoute(paths.secondFactor, admin)).toBe(paths.admin);
    expect(resolveRoute(paths.secondFactor, null)).toBe('/login?next=%2Fsegundo-factor');
    for (const viewer of others) {
      expect(resolveRoute(paths.secondFactor, viewer)).toBe(homeFor(viewer));
    }
  });

  it('builds the link back to the page the admin asked for', () => {
    expect(secondFactorPath()).toBe(paths.secondFactor);
    expect(secondFactorPath(paths.home)).toBe(paths.secondFactor);
    expect(secondFactorPath('/admin/flete')).toBe('/segundo-factor?next=%2Fadmin%2Fflete');
  });

  it('changes nothing for the other profiles', () => {
    for (const viewer of others) {
      expect(resolveRoute(paths.home, viewer)).toBe(homeFor(viewer));
      expect(resolveRoute(paths.admin, viewer)).toBe(homeFor(viewer));
    }
  });
});

describe('homeFor', () => {
  it.each([
    [admin, paths.admin],
    [adminAal1, paths.secondFactor],
    [logistics, paths.logistics],
    [logisticsAal1, paths.secondFactor],
    [employee, paths.logistics],
    [employeeAal1, paths.secondFactor],
    [approvedShipper, paths.shipper],
    [pendingShipper, paths.review],
    [{ role: 'shipper', company: { status: 'suspended' } } as SignedIn, paths.review],
    [newShipper, paths.completeCompany],
    [manager, paths.carrier],
    [coordinator, paths.carrier],
    [pendingManager, paths.review],
    [suspendedCoordinator, paths.review],
    [newManager, paths.completeCompany],
    [operator, paths.mobileOnly],
  ])('%o lands on %s', (viewer, home) => {
    expect(homeFor(viewer)).toBe(home);
  });
});

describe('resolveRoute', () => {
  it('sends visitors to the login, remembering where they were going', () => {
    expect(resolveRoute('/', null)).toBe('/login');
    expect(resolveRoute('/admin/empresas', null)).toBe('/login?next=%2Fadmin%2Fempresas');
    expect(resolveRoute('/cliente', null)).toBe('/login?next=%2Fcliente');
    expect(resolveRoute('/transportista/cargas', null)).toBe(
      '/login?next=%2Ftransportista%2Fcargas',
    );
    expect(resolveRoute('/restablecer', null)).toBe('/login?next=%2Frestablecer');
  });

  it('lets visitors open the auth screens and callbacks', () => {
    for (const path of [
      '/login',
      '/registro',
      '/recuperar',
      '/verificar-correo',
      '/auth/confirm',
    ]) {
      expect(resolveRoute(path, null)).toBeNull();
    }
  });

  it('opens the legal pages to everyone, signed in or not (B27)', () => {
    for (const viewer of [
      null,
      admin,
      approvedShipper,
      pendingShipper,
      manager,
      coordinator,
      operator,
    ]) {
      expect(resolveRoute('/aviso-de-privacidad', viewer)).toBeNull();
      expect(resolveRoute('/terminos', viewer)).toBeNull();
    }
    expect(resolveRoute('/terminos-falsos', null)).toBe('/login?next=%2Fterminos-falsos');
  });

  it('opens the public share links to everyone, signed in or not (G7)', () => {
    const token = 'Qm9vay1vZi1zaGFyZS10b2tlbnMtMzItYnl0ZXMtMDA';
    for (const viewer of [null, admin, approvedShipper, pendingShipper, manager, operator]) {
      expect(resolveRoute(`/compartido/${token}`, viewer)).toBeNull();
    }
    expect(resolveRoute('/compartido', null)).toBeNull();
    expect(resolveRoute('/compartidos', null)).toBe('/login?next=%2Fcompartidos');
  });

  it('opens the trip link page and the universal-link files to everyone (H2)', () => {
    const token = 'Qm9vay1vZi1zaGFyZS10b2tlbnMtMzItYnl0ZXMtMDA';
    for (const viewer of [null, admin, approvedShipper, manager, coordinator, operator]) {
      expect(resolveRoute(`/viaje/${token}`, viewer)).toBeNull();
      expect(resolveRoute('/.well-known/apple-app-site-association', viewer)).toBeNull();
      expect(resolveRoute('/.well-known/assetlinks.json', viewer)).toBeNull();
    }
    expect(resolveRoute('/viajes', null)).toBe('/login?next=%2Fviajes');
  });

  it('opens the links of an email change to everyone, and the token stays in the address (Y2)', () => {
    for (const viewer of [null, admin, approvedShipper, manager, coordinator, operator]) {
      expect(resolveRoute('/confirmar-correo', viewer)).toBeNull();
    }
    expect(confirmEmailChangePath('pkce_a+b')).toBe('/confirmar-correo?token_hash=pkce_a%2Bb');
    expect(resolveRoute(paths.shipperAccount, manager)).toBe('/transportista');
    expect(resolveRoute(paths.shipperAccount, approvedShipper)).toBeNull();
  });

  it('opens the internal share links only to the carrier staff, remembering the link (G7)', () => {
    const path = '/transportista/compartido/Qm9vay1vZi1zaGFyZS10b2tlbnMtMzItYnl0ZXMtMDA';
    expect(resolveRoute(path, null)).toBe(`/login?next=${encodeURIComponent(path)}`);
    expect(resolveRoute(path, manager)).toBeNull();
    expect(resolveRoute(path, coordinator)).toBeNull();
    expect(resolveRoute(path, approvedShipper)).toBe(paths.shipper);
  });

  it('hands an operator who opens a team link on the web over to the app (G7)', () => {
    const token = 'Qm9vay1vZi1zaGFyZS10b2tlbnMtMzItYnl0ZXMtMDA';
    expect(resolveRoute(`/transportista/compartido/${token}`, operator)).toBe(
      `${paths.mobileOnly}?compartido=${token}`,
    );
    // The handoff page itself is the operator's home: no loop.
    expect(resolveRoute(paths.mobileOnly, operator)).toBeNull();
    expect(resolveRoute('/transportista/cargas', operator)).toBe(paths.mobileOnly);
  });

  it('sends signed-in users away from the guest screens', () => {
    expect(resolveRoute('/login', approvedShipper)).toBe(paths.shipper);
    expect(resolveRoute('/login', coordinator)).toBe(paths.carrier);
    expect(resolveRoute('/registro', admin)).toBe(paths.admin);
    expect(resolveRoute('/auth/confirm', admin)).toBeNull();
  });

  it('keeps everyone but admins out of /admin', () => {
    expect(resolveRoute('/admin', admin)).toBeNull();
    expect(resolveRoute('/admin/usuarios', admin)).toBeNull();
    for (const viewer of [
      approvedShipper,
      pendingShipper,
      newShipper,
      manager,
      coordinator,
      operator,
    ]) {
      expect(resolveRoute('/admin', viewer)).toBe(homeFor(viewer));
      expect(resolveRoute('/admin/usuarios', viewer)).not.toBeNull();
    }
  });

  it('keeps an employee of Logística in its area, with the second factor (L1, L-D7)', () => {
    expect(needsSecondFactor(employeeAal1)).toBe(true);
    expect(resolveRoute(paths.logistics, employeeAal1)).toBe('/segundo-factor?next=%2Flogistica');
    expect(resolveRoute(paths.secondFactor, employee)).toBe(paths.logistics);
    // Never the terms prompt: the platform's staff is exempt.
    expect(resolveRoute(paths.logistics, { ...employee, termsAccepted: false })).toBeNull();
    for (const path of [
      paths.admin,
      paths.adminUsers,
      paths.shipper,
      paths.carrier,
      paths.review,
    ]) {
      expect(resolveRoute(path, employee)).toBe(paths.logistics);
    }
    expect(resolveRoute(paths.logistics, null)).toBe('/login?next=%2Flogistica');
  });

  it('opens the seven tabs of /logistica to the principal and an employee, and no one else (L2)', () => {
    const tabs = [
      paths.logistics,
      paths.logisticsLoads,
      paths.logisticsTrips,
      paths.logisticsDirectory,
      paths.logisticsFinance,
      paths.logisticsTeam,
      paths.logisticsNotifications,
      logisticsTeamMemberPath('5eed0001-0000-4000-8000-000000000002'),
    ];
    for (const path of tabs) {
      // The account passes the proxy; each screen then checks its own tab on the server.
      expect(resolveRoute(path, logistics)).toBeNull();
      expect(resolveRoute(path, employee)).toBeNull();
      expect(resolveRoute(path, employeeAal1)).toBe(
        `/segundo-factor?next=${encodeURIComponent(path)}`,
      );
      expect(resolveRoute(path, null)).toBe(`/login?next=${encodeURIComponent(path)}`);
      for (const viewer of [admin, approvedShipper, manager, coordinator, operator]) {
        expect(resolveRoute(path, viewer)).toBe(homeFor(viewer));
      }
    }
  });

  it('keeps Logística in its area, with the second factor (W2, D39-E1)', () => {
    expect(needsSecondFactor(logisticsAal1)).toBe(true);
    expect(resolveRoute(paths.logistics, logisticsAal1)).toBe('/segundo-factor?next=%2Flogistica');
    expect(resolveRoute(paths.secondFactor, logisticsAal1)).toBeNull();
    expect(resolveRoute(paths.secondFactor, logistics)).toBe(paths.logistics);
    expect(resolveRoute(paths.logistics, { ...logistics, termsAccepted: false })).toBeNull();
    for (const path of [
      paths.admin,
      paths.adminBrokered,
      paths.adminUsers,
      paths.adminSettings,
      paths.shipper,
      paths.carrier,
      paths.review,
      paths.completeCompany,
      paths.home,
      paths.signIn,
    ]) {
      expect(resolveRoute(path, logistics)).toBe(paths.logistics);
    }
    expect(resolveRoute(paths.logistics, null)).toBe('/login?next=%2Flogistica');
    for (const viewer of [admin, approvedShipper, pendingShipper, manager, coordinator, operator]) {
      expect(resolveRoute(paths.logistics, viewer)).toBe(homeFor(viewer));
      expect(resolveRoute('/logistica/cargas/x', viewer)).toBe(homeFor(viewer));
    }
  });

  it('does not treat look-alike paths as the admin area', () => {
    expect(resolveRoute('/administracion', approvedShipper)).toBeNull();
  });

  it('opens the shipper area only to approved shippers', () => {
    expect(resolveRoute('/cliente', approvedShipper)).toBeNull();
    expect(resolveRoute('/cliente/cargas', approvedShipper)).toBeNull();
    expect(resolveRoute('/cliente', pendingShipper)).toBe(paths.review);
    expect(resolveRoute('/cliente', newShipper)).toBe(paths.completeCompany);
    expect(resolveRoute('/cliente', admin)).toBe(paths.admin);
    expect(resolveRoute('/cliente', manager)).toBe(paths.carrier);
    expect(resolveRoute('/cliente', coordinator)).toBe(paths.carrier);
    expect(resolveRoute('/cliente/adjuntos?ruta=x', operator)).toBe(paths.mobileOnly);
  });

  it('opens the carrier area only to the staff of an approved carrier (G10a)', () => {
    for (const path of [
      '/transportista',
      '/transportista/cargas',
      '/transportista/negociaciones/abc',
      '/transportista/notificaciones',
    ]) {
      expect(resolveRoute(path, manager)).toBeNull();
      expect(resolveRoute(path, coordinator)).toBeNull();
    }
    expect(resolveRoute('/transportista', pendingManager)).toBe(paths.review);
    expect(resolveRoute('/transportista', suspendedCoordinator)).toBe(paths.review);
    expect(resolveRoute('/transportista', newManager)).toBe(paths.completeCompany);
    expect(resolveRoute('/transportista', approvedShipper)).toBe(paths.shipper);
    expect(resolveRoute('/transportista', admin)).toBe(paths.admin);
    expect(resolveRoute('/transportista/cargas', operator)).toBe(paths.mobileOnly);
    expect(resolveRoute('/transportistas', approvedShipper)).toBeNull();
  });

  it('shows the review and completion screens only when they apply', () => {
    expect(resolveRoute('/cuenta-en-revision', pendingShipper)).toBeNull();
    expect(resolveRoute('/cuenta-en-revision', pendingManager)).toBeNull();
    expect(resolveRoute('/cuenta-en-revision', approvedShipper)).toBe(paths.shipper);
    expect(resolveRoute('/cuenta-en-revision', manager)).toBe(paths.carrier);
    expect(resolveRoute('/completar-registro', newShipper)).toBeNull();
    expect(resolveRoute('/completar-registro', newManager)).toBeNull();
    expect(resolveRoute('/completar-registro', pendingShipper)).toBe(paths.review);
    expect(resolveRoute('/solo-app', operator)).toBeNull();
    expect(resolveRoute('/solo-app', admin)).toBe(paths.admin);
    // Carrier staff no longer live on the mobile-only screen (D06-E1).
    expect(resolveRoute('/solo-app', manager)).toBe(paths.carrier);
    expect(resolveRoute('/solo-app', coordinator)).toBe(paths.carrier);
  });

  it('routes the root to the home of each user', () => {
    expect(resolveRoute('/', admin)).toBe(paths.admin);
    expect(resolveRoute('/', pendingShipper)).toBe(paths.review);
    expect(resolveRoute('/', manager)).toBe(paths.carrier);
  });

  it('lets any signed-in user set a new password', () => {
    expect(resolveRoute('/restablecer', operator)).toBeNull();
    expect(resolveRoute('/restablecer', pendingShipper)).toBeNull();
  });
});

describe('path helpers', () => {
  it('builds the carrier web paths (G10a)', () => {
    expect(carrierLoadPath('abc')).toBe('/transportista/cargas/abc');
    expect(carrierNegotiationPath('abc')).toBe('/transportista/negociaciones/abc');
    expect(carrierTripPath('abc')).toBe('/transportista/viajes/abc');
    expect(carrierUnitPath('abc')).toBe('/transportista/flota/unidades/abc');
    expect(carrierOperatorPath('abc')).toBe('/transportista/flota/operadores/abc');
    expect(carrierDocumentFilePath('abc')).toBe('/transportista/flota/documentos/abc/archivo');
    expect(tripFileHref('documentos', 'a/b.pdf', 'transportista')).toBe(
      '/transportista/viajes/archivo?tipo=documentos&ruta=a%2Fb.pdf',
    );
    expect(tripFileHref('evidencia', 'a/b.jpg')).toBe(
      '/cliente/viajes/archivo?tipo=evidencia&ruta=a%2Fb.jpg',
    );
  });

  it('builds the share link paths (G7)', () => {
    expect(sharedPath('abc')).toBe('/compartido/abc');
    expect(carrierSharedPath('abc')).toBe('/transportista/compartido/abc');
    expect(sharedPath('a/b')).toBe('/compartido/a%2Fb');
  });

  it('points chat attachments at the viewer area', () => {
    expect(chatAttachmentHref('c/f.png')).toBe('/cliente/adjuntos?ruta=c%2Ff.png');
    expect(chatAttachmentHref('c/f.png', 'transportista')).toBe(
      '/transportista/adjuntos?ruta=c%2Ff.png',
    );
  });
});

describe('safeNextPath', () => {
  it('keeps same-origin paths with their query', () => {
    expect(safeNextPath('/cliente/cargas?estado=publicada')).toBe(
      '/cliente/cargas?estado=publicada',
    );
    expect(safeNextPath('/restablecer')).toBe('/restablecer');
  });

  it.each([
    null,
    undefined,
    '',
    'cliente',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/a/..//evil.example',
    '/cliente/..//evil.example?x=1',
    'javascript:alert(1)',
  ])('rejects %s', (next) => {
    expect(safeNextPath(next)).toBeNull();
  });
});

describe('the phone by SMS (W3, D15-E4)', () => {
  const held: SignedIn = { ...approvedShipper, phoneStep: 'confirm' };

  it('comes before the panel, and goes back to where the account was going', () => {
    for (const phoneStep of ['confirm', 'capture'] as const) {
      const viewer = { ...approvedShipper, phoneStep };
      expect(resolveRoute('/cliente/cargas', viewer)).toBe(
        '/confirmar-telefono?next=%2Fcliente%2Fcargas',
      );
      expect(resolveRoute(paths.home, viewer)).toBe(paths.confirmPhone);
      expect(resolveRoute(paths.confirmPhone, viewer)).toBeNull();
    }
  });

  it('holds nobody with the setting off or the phone confirmed', () => {
    for (const viewer of [approvedShipper, { ...approvedShipper, phoneStep: 'none' as const }]) {
      expect(resolveRoute(paths.shipper, viewer)).toBeNull();
      expect(resolveRoute(paths.confirmPhone, viewer)).toBe(paths.shipper);
    }
    expect(resolveRoute(paths.confirmPhone, null)).toBe('/login?next=%2Fconfirmar-telefono');
  });

  it('comes after the terms, and leaves the invitation and the legal pages open', () => {
    expect(resolveRoute(paths.shipper, { ...held, termsAccepted: false })).toBe(
      '/aceptar-terminos?next=%2Fcliente',
    );
    expect(resolveRoute(invitationPath('a'.repeat(43)), held)).toBeNull();
    expect(resolveRoute(paths.privacy, held)).toBeNull();
  });
});

describe('landingFor', () => {
  it('is the page itself when the account may open it, query included', () => {
    expect(landingFor('/cliente/cargas?estado=quoted', approvedShipper)).toBe(
      '/cliente/cargas?estado=quoted',
    );
    expect(landingFor(homeFor(logistics), logistics)).toBe(paths.logistics);
  });

  it('is the step of the entry it still owes, which keeps where it was going', () => {
    const held: SignedIn = { ...approvedShipper, phoneStep: 'confirm' };
    expect(landingFor('/cliente/cargas?p=2', held)).toBe(
      `/confirmar-telefono?next=${encodeURIComponent('/cliente/cargas?p=2')}`,
    );
    expect(landingFor('/admin/usuarios', adminAal1)).toBe(
      '/segundo-factor?next=%2Fadmin%2Fusuarios',
    );
    expect(landingFor(homeFor(adminAal1), adminAal1)).toBe(paths.secondFactor);
    expect(landingFor(paths.shipper, { ...approvedShipper, termsAccepted: false })).toBe(
      '/aceptar-terminos?next=%2Fcliente',
    );
  });

  it('is the home when the page belongs to someone else', () => {
    expect(landingFor('/admin', approvedShipper)).toBe(paths.shipper);
  });
});

describe('the code screens of Cognito (AWS12)', () => {
  const shipper = { role: 'shipper' as const, company: null };

  it('opens the sign-in code and the recovery code to signed-out visitors only', () => {
    for (const path of [paths.signInCode, paths.recoveryCode]) {
      expect(resolveRoute(path, null)).toBeNull();
      expect(resolveRoute(path, shipper)).toBe(homeFor(shipper));
    }
  });

  it('keeps where the staff were going after the code', () => {
    expect(signInCodePath('/admin')).toBe('/login/codigo?next=%2Fadmin');
    expect(signInCodePath(null)).toBe(paths.signInCode);
    expect(signInCodePath(paths.home)).toBe(paths.signInCode);
  });
});
