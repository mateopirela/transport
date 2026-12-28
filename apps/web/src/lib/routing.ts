// Route access rules for the web app (Cliente, Admin and, since G10a, the
// carrier's Gerente and Coordinador; D06-E1). Pure, so the proxy (optimistic
// redirects) and the layouts (authoritative checks) share one definition and
// it can be unit-tested. Data access itself is enforced by RLS in Postgres;
// this only decides which screens a user may open.
import {
  isPlatformStaff,
  LEGAL_PATHS,
  LOGISTICS_PATH,
  parseInvitationLink,
  SHARE_PATHS,
  TRIP_LINK_PATH,
  type PhoneVerificationStep,
  type UserRole,
  type VerificationStatus,
} from '@transport/shared';

export const paths = {
  home: '/',
  signIn: '/login',
  signUp: '/registro',
  forgotPassword: '/recuperar',
  /** AWS12, Cognito: the recovery code and the new password (guest only, under /recuperar). */
  recoveryCode: '/recuperar/codigo',
  /** AWS12, Cognito: the authenticator code of a sign-in (guest only, under /login). */
  signInCode: '/login/codigo',
  checkEmail: '/verificar-correo',
  /**
   * Where the confirmation link of an account created in the app ends (S1,
   * D15-E3): the email is confirmed on any device and the page offers the app.
   */
  emailConfirmed: '/correo-confirmado',
  /** Where the two links of an email change end (Y2); works with or without a session. */
  confirmEmailChange: '/confirmar-correo',
  resetPassword: '/restablecer',
  completeCompany: '/completar-registro',
  /** A signed-in account accepts the current version of the terms (I1). */
  acceptTerms: '/aceptar-terminos',
  /** A signed-in account confirms its phone with a code by SMS (W3, D15-E4). */
  confirmPhone: '/confirmar-telefono',
  /** The admin's second factor (R5, D46): enroll an authenticator app or type its code. */
  secondFactor: '/segundo-factor',
  /** Invitation links (G1b, G2): /invitacion/<token>, open with or without a session. */
  invitation: '/invitacion',
  review: '/cuenta-en-revision',
  shipper: '/cliente',
  shipperLoads: '/cliente/cargas',
  newLoad: '/cliente/cargas/nueva',
  shipperNotifications: '/cliente/notificaciones',
  shipperTrips: '/cliente/viajes',
  /** "Documentos de la empresa" of an approved shipper (I1: the annual cargo insurance). */
  shipperCompany: '/cliente/empresa',
  /** Cartera (I3): what the shipper owes Fulmis for each trip. */
  shipperPortfolio: '/cliente/cartera',
  /** Equipo (N8): the employees of a client and what each one may do. */
  shipperTeam: '/cliente/equipo',
  /** "Mi cuenta" (Y2): an employee of the client changes the email they sign in with. */
  shipperAccount: '/cliente/cuenta',
  /** An employee whose client company deactivated their account (N8). */
  disabledAccess: '/acceso-desactivado',
  carrier: '/transportista',
  carrierLoads: '/transportista/cargas',
  carrierNegotiations: '/transportista/negociaciones',
  carrierNotifications: '/transportista/notificaciones',
  carrierTrips: '/transportista/viajes',
  carrierFleet: '/transportista/flota',
  carrierUnits: '/transportista/flota/unidades',
  newCarrierUnit: '/transportista/flota/unidades/nuevo',
  carrierOperators: '/transportista/flota/operadores',
  newCarrierOperator: '/transportista/flota/operadores/nuevo',
  inviteCarrierOperator: '/transportista/flota/operadores/invitar',
  carrierRoutes: '/transportista/rutas',
  carrierCompany: '/transportista/empresa',
  /** Gone (D24-E2): the old address redirects to the carrier's home. */
  carrierSubscription: '/transportista/suscripcion',
  /** Cobranza (I3): what Fulmis pays the carrier for each trip. Only the Gerente (D53). */
  carrierCollections: '/transportista/cobranza',
  /** The stars of the coordinators and the operators (N7). */
  carrierRatings: '/transportista/evaluaciones',
  /** Flota (D52): the coordinators of the company, for the Gerente. */
  carrierCoordinators: '/transportista/flota/coordinadores',
  inviteCarrierCoordinator: '/transportista/flota/coordinadores/invitar',
  admin: '/admin',
  adminQueue: '/admin/verificacion',
  adminUsers: '/admin/usuarios',
  adminAudit: '/admin/auditoria',
  adminLoads: '/admin/cargas',
  adminTrips: '/admin/viajes',
  adminIncidents: '/admin/incidencias',
  adminRoads: '/admin/carreteras',
  /** Gone (D24-E2): the old address redirects to the admin's home. */
  adminSubscriptions: '/admin/suscripciones',
  /** Platform settings (I2): the pilot's support number and hours. */
  adminSettings: '/admin/ajustes',
  /** The freight ledger (I3): both sides of every trip and the SPEI payments. */
  adminFreight: '/admin/flete',
  /** Brokered loads (I6): the client's price, the carriers' rate and Transport's negotiation. */
  adminBrokered: '/admin/intermediadas',
  /** Logística (W2, D39-E1): the loads of the clients, to quote and negotiate. */
  logistics: LOGISTICS_PATH,
  logisticsTrips: `${LOGISTICS_PATH}/viajes`,
  logisticsLoads: `${LOGISTICS_PATH}/cargas`,
  logisticsDirectory: `${LOGISTICS_PATH}/directorio`,
  logisticsVerification: `${LOGISTICS_PATH}/directorio/verificacion`,
  logisticsCompanyInvitations: `${LOGISTICS_PATH}/directorio/invitaciones`,
  logisticsFinance: `${LOGISTICS_PATH}/finanzas`,
  logisticsTeam: `${LOGISTICS_PATH}/equipo`,
  logisticsNotifications: `${LOGISTICS_PATH}/notificaciones`,
  mobileOnly: '/solo-app',
  privacy: LEGAL_PATHS.privacy,
  terms: LEGAL_PATHS.terms,
  /** Public share links (G7): a load or the tracking of a trip, read-only, no session. */
  shared: SHARE_PATHS.public,
  /** Internal share links (G7): a load shared with the carrier's team. */
  carrierShared: SHARE_PATHS.internal,
  /** Trip link of the operator (H2): only offers to open the app, never reads the token. */
  tripLink: TRIP_LINK_PATH,
  /** Universal links (H2): apple-app-site-association and assetlinks.json. */
  wellKnown: '/.well-known',
} as const;

/** The web page of an invitation link (G2). */
export const invitationPath = (token: string) => `${paths.invitation}/${token}`;

/**
 * /invitacion (D43, R1): the page of a pasted invitation link (web, deep link
 * or the bare token), or null when it is not one.
 */
export function invitationPathFromLink(input: string | null | undefined): string | null {
  const token = parseInvitationLink(input);
  return token ? invitationPath(token) : null;
}

/** Shipper load detail and edit screens (B13). */
export const loadPath = (loadId: string) => `/cliente/cargas/${loadId}`;
export const editLoadPath = (loadId: string) => `/cliente/cargas/${loadId}/editar`;

/** Shipper negotiation (offer history and chat) of a load (B14). */
export const negotiationPath = (loadId: string, negotiationId: string) =>
  `/cliente/cargas/${loadId}/negociaciones/${negotiationId}`;

/** Shipper trip tracking (B15). */
export const tripPath = (tripId: string) => `/cliente/viajes/${tripId}`;

/** Equipo (N8): the permissions and the access of one employee of the client. */
export const shipperTeamMemberPath = (userId: string) => `${paths.shipperTeam}/${userId}`;

/** Logística (W3, D39-E1): the prices of a brokered load, its offers and its trip. */
export const logisticsLoadPath = (loadId: string) => `${LOGISTICS_PATH}/cargas/${loadId}`;

/** Logística (L7): one trip, with its map, timeline, incidents, closing list and chat. */
export const logisticsTripPath = (tripId: string) => `${LOGISTICS_PATH}/viajes/${tripId}`;

/** A file of the trip chat as Logística opens it (L7). */
export const logisticsChatAttachmentHref = (path: string) =>
  `${LOGISTICS_PATH}/viajes/adjuntos?ruta=${encodeURIComponent(path)}`;

/** Logística (L7): the viewer of the photos and documents of a trip it reads. */
export const logisticsTripFileHref = (kind: 'evidencia' | 'documentos', path: string) =>
  `${LOGISTICS_PATH}/viajes/archivo?tipo=${kind}&ruta=${encodeURIComponent(path)}`;

/** Equipo (L2): the permissions and the access of one employee. */
export const logisticsTeamMemberPath = (userId: string) => `${LOGISTICS_PATH}/equipo/${userId}`;

/** Directorio (L8): the file of one client or carrier. */
export const logisticsDirectoryCompanyPath = (companyId: string) =>
  `${LOGISTICS_PATH}/directorio/${companyId}`;

/** Equipo: where the principal sets when a badly rated carrier stops by itself (Z1). */
export const HOLD_POLICY_ANCHOR = 'pausa-por-calificacion';
export const holdPolicyPath = `${LOGISTICS_PATH}/equipo#${HOLD_POLICY_ANCHOR}`;

/**
 * Directorio (M2b): the file of a company opened on the page of the reviewer's
 * documents that holds `documentId`, scrolled to it. The page is looked up in
 * Postgres, so the link stays right when documents are added or decided.
 */
export const logisticsVerificationDocumentPath = (companyId: string, documentId: string) =>
  `${logisticsDirectoryCompanyPath(companyId)}?doc=${documentId}#doc-${documentId}`;

/** Directorio (L9): the viewer of the file of a document Logística reviews (audited). */
export const logisticsDocumentFileHref = (documentId: string) =>
  `${LOGISTICS_PATH}/directorio/documentos/${documentId}/archivo`;

/** Logística (L3): what one employee did, inside Equipo; only the principal opens it. */
export const logisticsEmployeeActivityPath = (userId: string) =>
  `${LOGISTICS_PATH}/equipo/${userId}/actividad`;

/**
 * The page of a link of the email change, with the token the email carries.
 * The page asks before confirming: opening the link alone changes nothing.
 */
export const confirmEmailChangePath = (tokenHash: string) =>
  `${paths.confirmEmailChange}?token_hash=${encodeURIComponent(tokenHash)}`;

/** Signed-in areas that share screens (chat attachments, notifications inbox, trip files). */
export type WebArea = 'cliente' | 'transportista';

/** Redirect to a short-lived signed URL of a trip's evidence photo or document. */
export const tripFileHref = (
  kind: 'evidencia' | 'documentos',
  path: string,
  area: WebArea = 'cliente',
) => `/${area}/viajes/archivo?tipo=${kind}&ruta=${encodeURIComponent(path)}`;

/** Redirect to a short-lived signed URL of a chat attachment (`{conversation}/{file}`). */
export const chatAttachmentHref = (path: string, area: WebArea = 'cliente') =>
  `/${area}/adjuntos?ruta=${encodeURIComponent(path)}`;

/** Carrier web (G10a): a published or negotiated load, as the carrier staff sees it. */
export const carrierLoadPath = (loadId: string) => `/transportista/cargas/${loadId}`;

/** Carrier web (G10a): one negotiation of the company (offers and chat). */
export const carrierNegotiationPath = (negotiationId: string) =>
  `/transportista/negociaciones/${negotiationId}`;

/** Public view of a shared load or trip tracking (G7); no session. */
export const sharedPath = (token: string) => `${paths.shared}/${encodeURIComponent(token)}`;

/** A load shared with the carrier's team (G7); needs a session of that company. */
export const carrierSharedPath = (token: string) =>
  `${paths.carrierShared}/${encodeURIComponent(token)}`;

/** Carrier web (G10b): a won trip of the company (assignment, map, documents, chat). */
export const carrierTripPath = (tripId: string) => `/transportista/viajes/${tripId}`;

/**
 * Where a Coordinador lands after joining by invitation (R3, D43): step 4 of
 * their profile, the units of their business units with their documents.
 */
export const coordinatorWelcomePath = `${paths.carrierUnits}?paso=4`;

/** Carrier web (G10b): a unit (vehicle) of the fleet, with its documents and availability. */
export const carrierUnitPath = (vehicleId: string) => `/transportista/flota/unidades/${vehicleId}`;

/** Carrier web (G10b): an operator of the fleet, with its documents. */
export const carrierOperatorPath = (operatorId: string) =>
  `/transportista/flota/operadores/${operatorId}`;

/** Carrier web (G10b): redirect to a short-lived signed URL of a fleet document's file. */
export const carrierDocumentFilePath = (documentId: string) =>
  `/transportista/flota/documentos/${documentId}/archivo`;

/** Admin company detail (verification of its documents, fleet and status). */
export const adminCompanyPath = (companyId: string) => `/admin/empresas/${companyId}`;

/** Admin load supervision and manual contracting (B16). */
export const adminLoadPath = (loadId: string) => `/admin/cargas/${loadId}`;

/** Admin brokered load (I6): its prices and the carriers' offers to Transport. */
export const adminBrokeredPath = (loadId: string) => `/admin/intermediadas/${loadId}`;

/** Admin-only redirect to a short-lived signed URL of a document's file. */
export const adminDocumentFilePath = (documentId: string) =>
  `/admin/documentos/${documentId}/archivo`;

/** The signed-in user as far as routing is concerned; `null` when signed out. */
export type Viewer = {
  role: UserRole;
  company: { status: VerificationStatus } | null;
  /** An account of a client (N8): false `active` once its company deactivated it. */
  client?: { active: boolean } | null;
  /**
   * False when the account has not accepted the current version of the
   * terms (TERMS_VERSION, I1): every screen sends it to /aceptar-terminos
   * first. The platform's staff (admin, Logística) is never asked.
   */
  termsAccepted?: boolean;
  /**
   * What the account has to do about its phone before its panel (W3, D15-E4):
   * type one (`capture`) or the code sent to it (`confirm`). `none` (or
   * missing) while the setting is off and for the platform's staff.
   */
  phoneStep?: PhoneVerificationStep;
  /**
   * Authenticator assurance level of the session (the verified JWT's `aal`):
   * `aal2` once the second factor was confirmed (R5, D46). The
   * platform's staff needs it for everything but /segundo-factor; a missing value counts as `aal1`.
   */
  aal?: 'aal1' | 'aal2';
} | null;

/** Query parameter of /solo-app with the token of a team link (G7). */
export const MOBILE_ONLY_SHARE_PARAM = 'compartido';

/** Screens for signed-out visitors; a signed-in user is sent to their home. */
const GUEST_ONLY = [paths.signIn, paths.signUp, paths.forgotPassword, paths.checkEmail];

/**
 * Open to everyone: auth callbacks must work with or without a session, the
 * legal pages (B27) are linked from the stores and the mobile app, the
 * public share links (G7) are read by anyone who has the token, an
 * invitation link (G2) is opened by a new person or by a signed-in
 * Coordinador who joins the company, and the trip link of the operator (H2)
 * and the universal-link files are opened by the phone before any session.
 * The links of an email change (Y2) are opened wherever each inbox is.
 */
const PUBLIC = [
  '/auth',
  paths.confirmEmailChange,
  paths.privacy,
  paths.terms,
  paths.shared,
  paths.invitation,
  paths.tripLink,
  paths.wellKnown,
];

/** Areas that only one kind of user may open: their home. */
const HOME_ONLY = [
  paths.shipper,
  paths.carrier,
  paths.logistics,
  paths.review,
  paths.completeCompany,
  paths.disabledAccess,
  paths.mobileOnly,
] as const;

function isUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** Whether the viewer is staff of the platform (admin, Logística) without the second factor yet (D46). */
export function needsSecondFactor(viewer: NonNullable<Viewer>): boolean {
  return isPlatformStaff(viewer.role) && viewer.aal !== 'aal2';
}

/** /segundo-factor, back to `next` (a path the admin asked for) afterwards. */
export function secondFactorPath(next?: string | null): string {
  return next && next !== paths.home
    ? `${paths.secondFactor}?next=${encodeURIComponent(next)}`
    : paths.secondFactor;
}

/** /login?factor=1: the authenticator app was just added; sign in with its code (AWS12). */
export const SECOND_FACTOR_ENROLLED_PARAM = 'factor';

/** /login/codigo, back to `next` after the authenticator code (AWS12, Cognito). */
export function signInCodePath(next?: string | null): string {
  return next && next !== paths.home
    ? `${paths.signInCode}?next=${encodeURIComponent(next)}`
    : paths.signInCode;
}

/** Whether the viewer has to confirm the phone before anything else (D15-E4). */
export function needsPhone(viewer: NonNullable<Viewer>): boolean {
  return viewer.phoneStep === 'capture' || viewer.phoneStep === 'confirm';
}

/** /confirmar-telefono, back to `next` (a path the account asked for) afterwards. */
export function confirmPhonePath(next?: string | null): string {
  return next && next !== paths.home
    ? `${paths.confirmPhone}?next=${encodeURIComponent(next)}`
    : paths.confirmPhone;
}

/** Where a signed-in user lands. */
export function homeFor(viewer: NonNullable<Viewer>): string {
  switch (viewer.role) {
    case 'admin':
      // D46: the panel only with the second factor; until then, its screen.
      return needsSecondFactor(viewer) ? paths.secondFactor : paths.admin;
    case 'logistics':
    case 'logistics_employee':
      // L1: an employee of the team lands where the principal does; what each
      // one sees is Postgres' (is_logistics, has_logistics_permission).
      return needsSecondFactor(viewer) ? paths.secondFactor : paths.logistics;
    case 'shipper':
      // N8: Postgres hides the company from a deactivated employee, so this
      // goes before the registration, which is for a client without a company.
      if (viewer.client?.active === false) return paths.disabledAccess;
      if (!viewer.company) return paths.completeCompany;
      return viewer.company.status === 'approved' ? paths.shipper : paths.review;
    case 'manager':
    case 'coordinator':
      // The Gerente and the Coordinador work on the web too (D06-E1, G10a).
      // A Gerente without a company registers it with its fiscal data (G2);
      // a Coordinador joins a company through an invitation link (G1b), so
      // for them this is only a fallback that points to the link.
      if (!viewer.company) return paths.completeCompany;
      return viewer.company.status === 'approved' ? paths.carrier : paths.review;
    case 'operator':
      // Operators only use the mobile app (D06).
      return paths.mobileOnly;
  }
}

/**
 * Decides whether `viewer` may open `pathname`. Returns `null` to allow it or
 * the path to redirect to.
 */
export function resolveRoute(pathname: string, viewer: Viewer): string | null {
  if (PUBLIC.some((base) => isUnder(pathname, base))) return null;

  if (GUEST_ONLY.some((base) => isUnder(pathname, base))) {
    return viewer ? homeFor(viewer) : null;
  }

  if (!viewer) {
    const next = pathname === paths.home ? '' : `?next=${encodeURIComponent(pathname)}`;
    return `${paths.signIn}${next}`;
  }

  // D46: an admin confirms the second factor before anything else. The
  // screen is open to them in aal1, so an admin without a factor (Mateo on
  // his first sign-in) enrolls one there instead of being locked out.
  if (isUnder(pathname, paths.secondFactor)) {
    return needsSecondFactor(viewer) ? null : homeFor(viewer);
  }
  if (needsSecondFactor(viewer)) return secondFactorPath(pathname);

  // I1: the current terms come before anything else (the platform's staff excepted).
  const mustAcceptTerms = viewer.termsAccepted === false && !isPlatformStaff(viewer.role);
  if (isUnder(pathname, paths.acceptTerms)) {
    return mustAcceptTerms ? null : homeFor(viewer);
  }
  if (mustAcceptTerms) {
    return `${paths.acceptTerms}?next=${encodeURIComponent(pathname)}`;
  }

  // D15-E4: then the phone, with the setting on. Postgres asks for it again
  // where it authorizes something (accept_coordinator_invitation).
  if (isUnder(pathname, paths.confirmPhone)) {
    return needsPhone(viewer) ? null : homeFor(viewer);
  }
  if (needsPhone(viewer)) return confirmPhonePath(pathname);

  const home = homeFor(viewer);
  if (pathname === paths.home) return home;
  // An operator who opens a team link (G7) on the web gets a way into the
  // app with the same token: /solo-app shows "Abrir en la app".
  if (viewer.role === 'operator' && pathname.startsWith(`${paths.carrierShared}/`)) {
    const token = pathname.slice(paths.carrierShared.length + 1);
    return `${paths.mobileOnly}?${MOBILE_ONLY_SHARE_PARAM}=${encodeURIComponent(token)}`;
  }
  if (isUnder(pathname, paths.admin)) return viewer.role === 'admin' ? null : home;
  for (const base of HOME_ONLY) {
    if (isUnder(pathname, base)) return home === base ? null : home;
  }
  // Anything else (e.g. /restablecer, unknown pages that render a 404).
  return null;
}

/**
 * Where a signed-in account really ends up when it asks for `pathname`: the
 * step of the entry it still owes (the second factor, the terms, the phone)
 * or its home. A server action redirects straight there, because the client
 * router does not follow a second redirect.
 */
export function landingFor(pathname: string, viewer: NonNullable<Viewer>): string {
  // `next` may carry a query: the rules only read the path.
  const { pathname: path } = new URL(pathname, 'http://localhost');
  const target = resolveRoute(path, viewer);
  if (!target) return pathname;
  // A step that keeps where it was going keeps it whole, query included.
  if (target.endsWith(`?next=${encodeURIComponent(path)}`)) {
    return `${target.slice(0, target.indexOf('?'))}?next=${encodeURIComponent(pathname)}`;
  }
  return target;
}

/**
 * Sanitizes a post-login `next` parameter: only same-origin relative paths
 * are accepted, so it cannot be used as an open redirect.
 */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  const base = 'http://localhost';
  const url = new URL(next, base);
  // Normalization can turn `/a/..//evil.example` into a protocol-relative path.
  if (url.origin !== base || url.pathname.startsWith('//')) return null;
  return `${url.pathname}${url.search}`;
}
