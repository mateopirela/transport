#!/usr/bin/env node
// End-to-end flows of the mobile app (F14): runs the Maestro flows of
// apps/mobile/.maestro in order against the local Supabase with the demo seed,
// and between them does what the app cannot:
//   - the shipper accepts the carrier's offer (the web does it with the same RPC),
//   - a trip of TT-01 sets off and the shipper cancels it (G5), so the
//     coordinator has a unit to release,
//   - G9: Héctor assigns Iván Garza (phone only) a trip of RF53-01; Sofía
//     publishes a load for the hombre-camión on the pilot corridor (so its
//     trip gets an assigned route to confirm, T3) and accepts his offer,
//   - H2: the coordinator sends the operator the link of his trip (twice, so
//     the first one is revoked),
//   - I4: the Gerente's CFDI to Fulmis of the seed's held trip (the document
//     picker is out of Maestro's reach),
//   - W4: the admin turns the confirmation of phones by SMS on for its flow, and
//     off again after it (no SMS is sent: supabase/config.toml has fixed codes),
//   - R2: the confirmation email of the hombre-camión who signs up in the
//     app (Mailpit), followed to the deep link the app opens,
//   - the API goes down and up again around the offline flow (the iOS
//     simulator shares the Mac's network, so the app is cut off from the
//     server by stopping the local API gateway, the Kong container).
// Screenshots of every step end up in <output>/screenshots.
//
//   pnpm e2e:mobile                          # reset the seed, run everything
//   pnpm e2e:mobile --no-reset               # on the current data
//   pnpm e2e:mobile --from 05-operator-pickup
//   pnpm e2e:mobile --only 08-operator-invite,20-terms-acceptance,24-carrier-sign-up-steps
//                                            # just those steps (and what each needs), e.g.
//                                            # the access flows on another phone size (R6)
//
// Environment (see apps/mobile/.maestro/README.md):
//   MAESTRO_DEVICE   simulator/emulator id (`xcrun simctl list devices`); default: the only one booted
//   METRO_URL        Metro as the device reaches it (default http://127.0.0.1:8081)
//   APP_ID           bundle id (default mx.transport.app)
//   E2E_MOBILE_OUTPUT  output folder (default e2e/mobile-results)
//   MAESTRO_BIN      Maestro CLI (default `maestro`)
//   SHEET_CLOSE      where iOS draws the close button of its "Use Strong Password?" sheet,
//                    as Maestro's 'x%,y%' (default the 6.9-inch iPhone's; '91%,54%' on a 4.7-inch SE)
//   E2E_MAILPIT_URL  Mailpit of the stack (default http://127.0.0.1:54324; scripts/local-ports.sh sets it)
//   SUPABASE_PROJECT_ID and the SUPABASE_*_PORT variables of scripts/local-ports.sh, as for `supabase start`.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Which steps run (--from, --only): pure, with its tests (Node strips the types).
import { selectSteps } from '../e2e/support/mobile-steps.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flowsDir = join(root, 'apps/mobile/.maestro');

// Seed (supabase/seed.sql): the GDL -> MTY load that CS53-01 wins as its return trip.
const RETURN_TRIP_LOAD = '5eed0005-0000-4000-8000-000000000002';
const SHIPPER = 'luis.ramirez@demo.test';
const DEMO_PASSWORD = 'Demo1234';
// G5: Héctor's torton TT-01 and Raúl Méndez ("Regional Monterrey"), for Sofía's load.
const RELEASE_SHIPPER = 'sofia.trevino@demo.test';
const RELEASE_COORDINATOR = 'hector.ibarra@demo.test';
const RELEASE_OPERATOR = 'raul.mendez@demo.test';
const TORTON = '5eed0004-0000-4000-8000-000000000004';
const RAUL = '5eed0003-0000-4000-8000-000000000002';
// G9: Iván Garza (phone only, "Regional Monterrey") gets a trip of RF53-01, and
// the hombre-camión José Sánchez (JSM-01) offers on a load of his own.
const REEFER = '5eed0004-0000-4000-8000-000000000003';
const IVAN = '5eed0003-0000-4000-8000-000000000007';
const OWNER_OPERATOR_LOAD = 'Rollos de cartón (E2E G9, hombre-camión)';
// T3 (D31-E1): that load runs the pilot corridor MTY–GDL (both ends within its
// 60 km), so assign_trip stores its route and José confirms it before leaving.
const CORRIDOR_ORIGIN = {
  address: 'Av. Manuel Ordóñez 100',
  city: 'Santa Catarina',
  state: 'Nuevo León',
  lat: 25.6733,
  lng: -100.4584,
};
const CORRIDOR_DESTINATION = {
  address: 'Av. Tonaltecas 200',
  city: 'Tonalá',
  state: 'Jalisco',
  lat: 20.6242,
  lng: -103.2342,
};
// H2: Andrea Cavazos sends Pedro López (operator row) the link of his trip.
const TRIP_LINK_COORDINATOR = 'andrea.cavazos@demo.test';
// I1: the Gerente who issues the operator link of 20-terms-acceptance, and
// the business unit it joins ("Regional Monterrey").
const TERMS_MANAGER = 'jorge.villarreal@demo.test';
const REGIONAL_UNIT = '5eed0009-0000-4000-8000-000000000002';
const PEDRO = '5eed0003-0000-4000-8000-000000000001';
// I4: Jorge's CFDI to Fulmis of the seed's held MTY -> GDL trip ($38,800 net),
// so 23-quick-pay can ask for its quick pay.
const QUICK_PAY_MANAGER = 'jorge.villarreal@demo.test';
const HELD_TRIP = '5eed0008-0000-4000-8000-000000000008';
// R2: the hombre-camión who signs up in 24-carrier-sign-up-steps.
const NEW_OWNER_OPERATOR = 'rosa.elizondo@demo.test';
// The admin of the seed sets Fulmis' RFC (synthetic), which the CFDI is checked against.
const ADMIN = 'admin@demo.test';
const FULMIS_RFC = 'FUL201015AB1';

const args = process.argv.slice(2);
const reset = !args.includes('--no-reset');
const fromIndex = args.indexOf('--from');
const from = fromIndex >= 0 ? args[fromIndex + 1] : undefined;
const onlyIndex = args.indexOf('--only');
const only =
  onlyIndex >= 0
    ? (args[onlyIndex + 1] ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
    : undefined;

const metroUrl = process.env.METRO_URL || 'http://127.0.0.1:8081';
const sheetClose = process.env.SHEET_CLOSE;
const appId = process.env.APP_ID || 'mx.transport.app';
const output = resolve(root, process.env.E2E_MOBILE_OUTPUT || 'e2e/mobile-results');
const maestro = process.env.MAESTRO_BIN || 'maestro';
const device = process.env.MAESTRO_DEVICE;

// A stuck simulator driver must not hang the run forever.
const STEP_TIMEOUT_MS = 15 * 60 * 1000;

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: 'inherit',
    timeout: STEP_TIMEOUT_MS,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(' ')} failed`);
}

function capture(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(' ')} failed`);
  return result.stdout;
}

/** API URL and anon key of the running stack (`supabase status -o env`). */
function supabaseStatus() {
  const values = Object.fromEntries(
    capture('supabase', ['status', '-o', 'env'])
      .split('\n')
      .map((line) => /^([A-Z_]+)="?(.*?)"?$/u.exec(line.trim()))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
  if (!values.API_URL || !values.ANON_KEY)
    throw new Error('supabase status has no API_URL/ANON_KEY');
  return { apiUrl: values.API_URL, anonKey: values.ANON_KEY };
}

/** Docker container of the API gateway: supabase_kong_<project id>. */
function gatewayContainer() {
  let projectId = process.env.SUPABASE_PROJECT_ID;
  if (!projectId) {
    const config = readFileSync(join(root, 'supabase/config.toml'), 'utf8');
    projectId = /^project_id\s*=\s*"([^"]+)"/mu.exec(config)?.[1];
  }
  if (!projectId) throw new Error('no Supabase project id');
  return `supabase_kong_${projectId}`;
}

/**
 * fetch, retried a few times when the connection itself fails (never on an
 * HTTP error). Only for requests that are safe to repeat: a write whose
 * response is lost could otherwise run twice (a second load, a second offer).
 */
async function fetchWithRetry(url, init, { retry }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (error) {
      if (!retry || attempt >= 5) throw error;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

/**
 * Reads and the password sign-in change nothing, and a setting set twice to
 * the same value is the same, so a retry cannot duplicate anything. (After a
 * flow of minutes the server has closed the connection the call would reuse.)
 */
function safeToRepeat(path, body) {
  return (
    body === undefined ||
    path.startsWith('/auth/v1/token?grant_type=password') ||
    path === '/rest/v1/rpc/admin_set_platform_setting'
  );
}

async function api(status, path, { token, body } = {}) {
  const response = await fetchWithRetry(
    `${status.apiUrl}${path}`,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        apikey: status.anonKey,
        authorization: `Bearer ${token ?? status.anonKey}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { retry: safeToRepeat(path, body) },
  );
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/** The shipper accepts the carrier's pending offer on the return trip (accept_offer). */
async function shipperAccepts(status) {
  const session = await api(status, '/auth/v1/token?grant_type=password', {
    body: { email: SHIPPER, password: DEMO_PASSWORD },
  });
  const offers = await api(
    status,
    `/rest/v1/offers?select=id&load_id=eq.${RETURN_TRIP_LOAD}&side=eq.carrier&status=eq.pending`,
    { token: session.access_token },
  );
  if (offers.length !== 1) throw new Error(`expected 1 pending offer, got ${offers.length}`);
  await api(status, '/rest/v1/rpc/accept_offer', {
    token: session.access_token,
    body: { p_offer_id: offers[0].id },
  });
  console.log(`${SHIPPER} accepted the offer on the return trip.`);
}

async function signIn(status, email) {
  const session = await api(status, '/auth/v1/token?grant_type=password', {
    body: { email, password: DEMO_PASSWORD },
  });
  return session.access_token;
}

/**
 * The seed's admin, past the second factor (R5: admin RPCs ask for aal2):
 * signs in with the password, then answers a TOTP challenge with a code of
 * the seed's test key.
 */
async function adminSignIn(status) {
  const password = await signIn(status, ADMIN);
  const user = await api(status, '/auth/v1/user', { token: password });
  const factor = (user.factors ?? []).find(
    (f) => f.factor_type === 'totp' && f.status === 'verified',
  );
  if (!factor) throw new Error(`${ADMIN} has no verified TOTP factor in the seed`);
  const { DEMO_ADMIN_TOTP_KEY, unusedCode } = await import('../e2e/support/totp.ts');
  const challenge = await api(status, `/auth/v1/factors/${factor.id}/challenge`, {
    token: password,
    body: {},
  });
  const session = await api(status, `/auth/v1/factors/${factor.id}/verify`, {
    token: password,
    body: { challenge_id: challenge.id, code: await unusedCode(DEMO_ADMIN_TOTP_KEY) },
  });
  return session.access_token;
}

/** The admin's session of the platform settings, one per run (each sign-in spends a code). */
let settingsAdmin;

/**
 * The shipper publishes its draft directly to the carriers. Since W2 (D39-E1)
 * every load goes through Logística unless the admin opens it, so it is open
 * only for the call.
 */
async function publishDirectly(status, shipper, loadId) {
  settingsAdmin ??= await adminSignIn(status);
  const open = (value) =>
    api(status, '/rest/v1/rpc/admin_set_platform_setting', {
      token: settingsAdmin,
      body: { p_key: 'loads.direct_publishing', p_value: value },
    });
  await open(true);
  try {
    await api(status, '/rest/v1/rpc/publish_load', {
      token: shipper,
      body: { p_load_id: loadId },
    });
  } finally {
    await open(false);
  }
}

/**
 * G5: Sofía publishes a MTY → Apodaca torton load, Héctor offers TT-01, she
 * accepts, he assigns Raúl, Raúl sets off and Sofía cancels the trip: TT-01
 * waits for Héctor to release it (10-coordinator-release.yaml).
 */
async function tripCancelledOnTheWay(status) {
  const [shipper, coordinator, operator] = await Promise.all(
    [RELEASE_SHIPPER, RELEASE_COORDINATOR, RELEASE_OPERATOR].map((email) => signIn(status, email)),
  );
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const loadId = await api(status, '/rest/v1/rpc/create_load', {
    token: shipper,
    body: {
      p_load: {
        origin: {
          address: 'Av. Constitución 100',
          city: 'Monterrey',
          state: 'Nuevo León',
          lat: 25.6866,
          lng: -100.3161,
        },
        destination: {
          address: 'Carretera Miguel Alemán 500',
          city: 'Apodaca',
          state: 'Nuevo León',
          lat: 25.7817,
          lng: -100.1886,
        },
        pickupWindow: { start: at(2), end: at(6) },
        deliveryWindow: { start: at(8), end: at(12) },
        cargoType: 'palletized',
        description: 'Tarimas (E2E G5)',
        weightKg: 9000,
        unitType: 'torton',
        specialRequirements: [],
        proposedPriceCents: 1_200_000,
      },
    },
  });
  await publishDirectly(status, shipper, loadId);
  const offerId = await api(status, '/rest/v1/rpc/make_offer', {
    token: coordinator,
    body: { p_load_id: loadId, p_amount_cents: 1_200_000, p_vehicle_id: TORTON },
  });
  const tripId = await api(status, '/rest/v1/rpc/accept_offer', {
    token: shipper,
    body: { p_offer_id: offerId },
  });
  await api(status, '/rest/v1/rpc/assign_trip', {
    token: coordinator,
    body: { p_trip_id: tripId, p_vehicle_id: TORTON, p_operator_id: RAUL },
  });
  await api(status, '/rest/v1/rpc/record_trip_event', {
    token: operator,
    body: {
      p_trip_id: tripId,
      p_event_type: 'departed',
      p_occurred_at: new Date().toISOString(),
      p_latitude: 25.6866,
      p_longitude: -100.3161,
    },
  });
  await api(status, '/rest/v1/rpc/cancel_trip', {
    token: shipper,
    body: { p_trip_id: tripId, p_reason_code: 'shipper_request', p_notes: '' },
  });
  console.log(
    `${RELEASE_SHIPPER} cancelled the TT-01 trip on its way: TT-01 waits for its release.`,
  );
}

/**
 * A published load of Sofía (Empaques Plásticos Regios): Monterrey → Saltillo,
 * or the `origin` and `destination` given, delivered `transitHours` after the
 * pickup opens.
 */
async function sofiaPublishes(
  status,
  shipper,
  { unitType, description, startsIn, origin, destination, transitHours = 6 },
) {
  const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const loadId = await api(status, '/rest/v1/rpc/create_load', {
    token: shipper,
    body: {
      p_load: {
        origin: origin ?? {
          address: 'Av. Constitución 100',
          city: 'Monterrey',
          state: 'Nuevo León',
          lat: 25.6866,
          lng: -100.3161,
        },
        destination: destination ?? {
          address: 'Blvd. Venustiano Carranza 2000',
          city: 'Saltillo',
          state: 'Coahuila',
          lat: 25.4383,
          lng: -100.9737,
        },
        pickupWindow: { start: at(startsIn), end: at(startsIn + 4) },
        deliveryWindow: {
          start: at(startsIn + transitHours),
          end: at(startsIn + transitHours + 4),
        },
        cargoType: 'palletized',
        description,
        weightKg: 8000,
        unitType,
        specialRequirements: [],
        proposedPriceCents: 900_000,
      },
    },
  });
  await publishDirectly(status, shipper, loadId);
  return loadId;
}

/**
 * G9: Sofía publishes a refrigerated Monterrey → Saltillo load, Héctor offers
 * RF53-01, she accepts and he assigns Iván Garza, the operator who signs in
 * with his phone (12-operator-phone.yaml).
 */
async function tripForIvan(status) {
  const [shipper, coordinator] = await Promise.all(
    [RELEASE_SHIPPER, RELEASE_COORDINATOR].map((email) => signIn(status, email)),
  );
  const loadId = await sofiaPublishes(status, shipper, {
    unitType: 'refrigerated',
    description: 'Lácteos refrigerados (E2E G9)',
    startsIn: 8,
  });
  const offerId = await api(status, '/rest/v1/rpc/make_offer', {
    token: coordinator,
    body: { p_load_id: loadId, p_amount_cents: 900_000, p_vehicle_id: REEFER },
  });
  const tripId = await api(status, '/rest/v1/rpc/accept_offer', {
    token: shipper,
    body: { p_offer_id: offerId },
  });
  await api(status, '/rest/v1/rpc/assign_trip', {
    token: coordinator,
    body: { p_trip_id: tripId, p_vehicle_id: REEFER, p_operator_id: IVAN },
  });
  console.log(`${RELEASE_COORDINATOR} assigned RF53-01 and Iván Garza to Sofía's trip.`);
}

/**
 * G9: a torton load for the hombre-camión's JSM-01 (available in 12 hours),
 * on the pilot corridor (T3): Santa Catarina → Tonalá.
 */
async function ownerOperatorLoad(status) {
  const shipper = await signIn(status, RELEASE_SHIPPER);
  await sofiaPublishes(status, shipper, {
    unitType: 'torton',
    description: OWNER_OPERATOR_LOAD,
    startsIn: 14,
    origin: CORRIDOR_ORIGIN,
    destination: CORRIDOR_DESTINATION,
    transitHours: 20,
  });
  console.log(`${RELEASE_SHIPPER} published the Santa Catarina → Tonalá load for JSM-01.`);
}

/** G9: Sofía accepts José's offer on that load (13-owner-operator-offer.yaml). */
async function shipperAcceptsOwnerOperator(status) {
  const shipper = await signIn(status, RELEASE_SHIPPER);
  const loads = await api(
    status,
    `/rest/v1/loads?select=id&description=eq.${encodeURIComponent(OWNER_OPERATOR_LOAD)}`,
    { token: shipper },
  );
  if (loads.length !== 1) throw new Error(`expected 1 hombre-camión load, got ${loads.length}`);
  const offers = await api(
    status,
    `/rest/v1/offers?select=id&load_id=eq.${loads[0].id}&side=eq.carrier&status=eq.pending`,
    { token: shipper },
  );
  if (offers.length !== 1) throw new Error(`expected 1 pending offer, got ${offers.length}`);
  await api(status, '/rest/v1/rpc/accept_offer', {
    token: shipper,
    body: { p_offer_id: offers[0].id },
  });
  console.log(`${RELEASE_SHIPPER} accepted the hombre-camión's offer.`);
}

/**
 * H2: Andrea (Pedro's coordinator) sends him the link of his trip twice: the
 * first link is revoked by the second. 16-operator-trip-link opens both.
 */
let tripLinks = null;

/** I1: Jorge issues a fresh operator link for 20-terms-acceptance. */
let termsLink = null;
async function operatorLinkForTerms(status) {
  const manager = await signIn(status, TERMS_MANAGER);
  const [link] = await api(status, '/rest/v1/rpc/create_invitation', {
    token: manager,
    body: {
      p_kind: 'operator',
      p_business_unit_ids: [REGIONAL_UNIT],
      p_invitee_name: 'Lucía Torres',
    },
  });
  termsLink = { INVITE_TOKEN: link.token };
  console.log(`${TERMS_MANAGER} issued an operator link for Regional Monterrey.`);
}
async function tripLinksForPedro(status) {
  const coordinator = await signIn(status, TRIP_LINK_COORDINATOR);
  const trips = await api(
    status,
    `/rest/v1/trips?select=id&operator_id=eq.${PEDRO}&status=in.(assigned,en_route_to_pickup,at_pickup,loading,in_transit,at_delivery,unloading)&order=created_at`,
    { token: coordinator },
  );
  if (trips.length === 0) throw new Error('Pedro has no trip on the road');
  const issue = async () => {
    const [link] = await api(status, '/rest/v1/rpc/create_trip_operator_link', {
      token: coordinator,
      body: { p_trip_id: trips[0].id },
    });
    return link.token;
  };
  const revoked = await issue();
  const live = await issue();
  tripLinks = { TRIP_TOKEN: live, REVOKED_TOKEN: revoked };
  console.log(`${TRIP_LINK_COORDINATOR} sent Pedro the link of trip ${trips[0].id}.`);
}

/**
 * I4: Jorge uploads his CFDI to Fulmis of the held trip through the
 * validate-carrier-cfdi Edge Function (the app picks the file with the
 * document picker, which Maestro cannot drive). Synthetic CFDI (made-up RFCs
 * and UUID).
 */
async function carrierCfdiForHeldTrip(status) {
  // Since I4 a quick pay needs the CFDI validated against Fulmis' RFC, which
  // the seed leaves unset: the admin sets it first, as on /admin/ajustes.
  const admin = await adminSignIn(status);
  await api(status, '/rest/v1/rpc/admin_set_platform_setting', {
    token: admin,
    body: { p_key: 'fulmis.rfc', p_value: FULMIS_RFC },
  });
  const token = await signIn(status, QUICK_PAY_MANAGER);
  const { syntheticCfdi } = await import('../packages/shared/src/freight/cfdi-fixtures.ts');
  const body = new FormData();
  body.append('tripId', HELD_TRIP);
  const xml = syntheticCfdi({
    issuerRfc: 'TRN120210LP4',
    receiverRfc: FULMIS_RFC,
    total: '38800.00',
    uuid: crypto.randomUUID(),
  });
  body.append('xml', new Blob([xml], { type: 'application/xml' }), 'cfdi.xml');
  const response = await fetch(`${status.apiUrl}/functions/v1/validate-carrier-cfdi`, {
    method: 'POST',
    headers: { apikey: status.anonKey, authorization: `Bearer ${token}` },
    body,
  });
  if (!response.ok)
    throw new Error(`validate-carrier-cfdi: ${response.status} ${await response.text()}`);
  console.log(`${QUICK_PAY_MANAGER} uploaded his CFDI of trip ${HELD_TRIP}.`);
}

/**
 * R2: the confirmation email of 24-carrier-sign-up-steps (Mailpit), followed
 * to the app: its token goes to Supabase's verify endpoint with the app's
 * callback, which answers with the deep link and the PKCE code
 * (transport://auth/callback?code=…) for 25 to open. (The email's own link
 * goes to the web, which would register the company by itself.)
 */
let confirmLink = null;
async function confirmCarrierSignUp(status) {
  const mailpit = process.env.E2E_MAILPIT_URL || 'http://127.0.0.1:54324';
  const query = encodeURIComponent(`to:"${NEW_OWNER_OPERATOR}"`);
  let html = null;
  for (let attempt = 0; attempt < 30 && html === null; attempt += 1) {
    const search = await fetch(`${mailpit}/api/v1/search?query=${query}`).then((r) => r.json());
    const id = search.messages?.[0]?.ID;
    if (id) html = (await fetch(`${mailpit}/api/v1/message/${id}`).then((r) => r.json())).HTML;
    else await new Promise((r) => setTimeout(r, 1000));
  }
  if (!html) throw new Error(`no confirmation email to ${NEW_OWNER_OPERATOR}`);
  const tokenHash = /token_hash=([^&"]+)/u.exec(html)?.[1];
  if (!tokenHash) throw new Error('the confirmation email has no token');
  const verify = new URL(`${status.apiUrl}/auth/v1/verify`);
  verify.searchParams.set('token', tokenHash);
  verify.searchParams.set('type', 'signup');
  verify.searchParams.set('redirect_to', 'transport://auth/callback');
  const response = await fetch(verify, { redirect: 'manual' });
  const location = response.headers.get('location') ?? '';
  if (!location.startsWith('transport://auth/callback?code='))
    throw new Error(`the confirmation went to ${location || response.status}`);
  confirmLink = { CONFIRM_LINK: location };
  console.log(`${NEW_OWNER_OPERATOR} confirmed her email.`);
}

/** W4 (D15-E4): the admin turns the confirmation of phones by SMS on or off. */
async function phoneVerification(status, on) {
  settingsAdmin ??= await adminSignIn(status);
  await api(status, '/rest/v1/rpc/admin_set_platform_setting', {
    token: settingsAdmin,
    body: { p_key: 'auth.phone_verification', p_value: on },
  });
  phoneVerificationOn = on;
  console.log(`${ADMIN} turned the phone verification ${on ? 'on' : 'off'}.`);
}
/** Whether this run left it on (a failed flow), so the end of the run turns it off. */
let phoneVerificationOn = false;

function apiDown() {
  run('docker', ['stop', gatewayContainer()]);
  console.log('API gateway stopped: the app is offline.');
}

async function apiUp(status) {
  run('docker', ['start', gatewayContainer()]);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${status.apiUrl}/auth/v1/health`, {
        headers: { apikey: status.anonKey },
      });
      if (response.ok) {
        console.log('API gateway is back.');
        return;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('the API did not come back');
}

function flow(name, env = {}) {
  const devClientUrl = `exp+transport://expo-development-client/?url=${encodeURIComponent(metroUrl)}`;
  run(maestro, [
    ...(device ? ['--device', device] : []),
    'test',
    '-e',
    `APP_ID=${appId}`,
    '-e',
    `DEV_CLIENT_URL=${devClientUrl}`,
    ...(sheetClose ? ['-e', `SHEET_CLOSE=${sheetClose}`] : []),
    ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    '--test-output-dir',
    join(output, 'maestro', name),
    join(flowsDir, `${name}.yaml`),
  ]);
}

/** Copies every screenshot the flows took to <output>/screenshots. */
function collectScreenshots() {
  const target = join(output, 'screenshots');
  mkdirSync(target, { recursive: true });
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (dir.endsWith('takeScreenshot') && entry.endsWith('.png')) {
        copyFileSync(path, join(target, entry));
      }
    }
  };
  if (existsSync(join(output, 'maestro'))) walk(join(output, 'maestro'));
  console.log(`Screenshots: ${target}`);
}

// `needs`: the step that sets up what a flow expects, run first when the run
// starts at that flow (--from) or asks for it (--only); on a fresh seed, with
// whatever that step needs in turn (e2e/support/mobile-steps.ts).
const steps = [
  // H4: reads the tolls and the suggested road of the return trip before 01 offers on it.
  { name: '18-carrier-road', run: () => flow('18-carrier-road') },
  { name: '01-carrier-offer', run: () => flow('01-carrier-offer') },
  // Luis accepts the offer 01 made.
  { name: 'shipper-accepts', needs: '01-carrier-offer', run: (status) => shipperAccepts(status) },
  { name: '02-operator-unloading', run: () => flow('02-operator-unloading') },
  { name: '03-carrier-assign', run: () => flow('03-carrier-assign') },
  { name: '04-carrier-counteroffer', run: () => flow('04-carrier-counteroffer') },
  { name: '05-operator-pickup', run: () => flow('05-operator-pickup') },
  { name: 'api-down', run: () => apiDown() },
  {
    name: '06-operator-incident-offline',
    needs: 'api-down',
    run: () => flow('06-operator-incident-offline'),
  },
  { name: 'api-up', run: (status) => apiUp(status) },
  { name: '07-operator-delivery', run: () => flow('07-operator-delivery') },
  // H5: Miguel starts unloading where his company measured it (continues 07).
  {
    name: '19-operator-unload-estimate',
    needs: '07-operator-delivery',
    run: () => flow('19-operator-unload-estimate'),
  },
  { name: '08-operator-invite', run: () => flow('08-operator-invite') },
  // I1: the terms checkbox is required to create the account from a link.
  { name: 'operator-link-for-terms', run: (status) => operatorLinkForTerms(status) },
  {
    name: '20-terms-acceptance',
    needs: 'operator-link-for-terms',
    run: () => flow('20-terms-acceptance', termsLink ?? {}),
  },
  // G5 before G4: Héctor's TT-01 trip (and Raúl) are in "Regional Monterrey";
  // 09 moves TT-01 to "Bajío" once it is released.
  { name: 'trip-cancelled-on-the-way', run: (status) => tripCancelledOnTheWay(status) },
  {
    name: '10-coordinator-release',
    needs: 'trip-cancelled-on-the-way',
    run: () => flow('10-coordinator-release'),
  },
  { name: '09-manager-company', run: () => flow('09-manager-company') },
  { name: '11-coordinator-isolation', run: () => flow('11-coordinator-isolation') },
  { name: 'trip-for-ivan', run: (status) => tripForIvan(status) },
  { name: '12-operator-phone', needs: 'trip-for-ivan', run: () => flow('12-operator-phone') },
  { name: 'owner-operator-load', run: (status) => ownerOperatorLoad(status) },
  {
    name: '13-owner-operator-offer',
    needs: 'owner-operator-load',
    run: () => flow('13-owner-operator-offer'),
  },
  // Sofía accepts the offer 13 made.
  {
    name: 'owner-operator-accepted',
    needs: '13-owner-operator-offer',
    run: (status) => shipperAcceptsOwnerOperator(status),
  },
  {
    name: '14-owner-operator-trip',
    needs: 'owner-operator-accepted',
    run: () => flow('14-owner-operator-trip'),
  },
  // H1: Pedro reports to his coordinator; his cancelled trip comes from the seed.
  { name: '15-operator-report', run: () => flow('15-operator-report') },
  // H2: the link of Pedro's trip, opened without a session (and a revoked one).
  { name: 'trip-links-for-pedro', run: (status) => tripLinksForPedro(status) },
  {
    name: '16-operator-trip-link',
    needs: 'trip-links-for-pedro',
    run: () => flow('16-operator-trip-link', tripLinks ?? {}),
  },
  // T3 (D52): Flota and "Más" of the Gerente. Read-only, on whatever the flows above left.
  { name: '17-manager-fleet', run: () => flow('17-manager-fleet') },
  // I3: read-only, nothing above pays the seed's Escobedo → Saltillo trip.
  { name: '21-carrier-collections', run: () => flow('21-carrier-collections') },
  // I6: read-only, nothing above offers on the seed's brokered load.
  { name: '22-brokered-load', run: () => flow('22-brokered-load') },
  // I4: the CFDI of the seed's held trip (Edge Function), then its quick pay.
  { name: 'cfdi-for-held-trip', run: (status) => carrierCfdiForHeldTrip(status) },
  { name: '23-quick-pay', needs: 'cfdi-for-held-trip', run: () => flow('23-quick-pay') },
  // R2: a hombre-camión signs up in steps; the confirmation registers her company.
  { name: '24-carrier-sign-up-steps', run: () => flow('24-carrier-sign-up-steps') },
  { name: 'confirm-carrier-sign-up', run: (status) => confirmCarrierSignUp(status) },
  {
    name: '25-carrier-sign-up-confirm',
    needs: '24-carrier-sign-up-steps',
    run: () => flow('25-carrier-sign-up-confirm', confirmLink ?? {}),
  },
  // W4 (D57): the address of the company, in "Mi empresa".
  { name: '26-manager-address', run: () => flow('26-manager-address') },
  // W4 (D15-E4): last, so no other flow has to confirm its phone.
  { name: 'phone-verification-on', run: (status) => phoneVerification(status, true) },
  {
    name: '27-phone-verification',
    needs: 'phone-verification-on',
    run: () => flow('27-phone-verification'),
  },
];

const pending = selectSteps(steps, { from, only, reset });

// Results of the steps about to run are replaced, never mixed with an older run.
rmSync(join(output, 'screenshots'), { recursive: true, force: true });
for (const step of pending)
  rmSync(join(output, 'maestro', step.name), { recursive: true, force: true });

/** Starts the gateway again if a step left it stopped. Synchronous: also runs on signals. */
function restoreGateway() {
  const gateway = gatewayContainer();
  const running = capture('docker', ['inspect', '-f', '{{.State.Running}}', gateway]).trim();
  if (running === 'true') return false;
  run('docker', ['start', gateway]);
  return true;
}

// Ctrl-C or a kill during the offline flow must not leave the local API down.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try {
      if (restoreGateway()) console.log('API gateway started again.');
    } finally {
      process.exit(130);
    }
  });
}

if (reset) run('supabase', ['db', 'reset']);
const status = supabaseStatus();
let failed = false;
try {
  for (const step of pending) {
    console.log(`\n=== ${step.name}`);
    await step.run(status);
  }
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  // Never leave the local API down.
  if (restoreGateway()) await apiUp(status);
  if (phoneVerificationOn) {
    await phoneVerification(status, false).catch((error) => {
      failed = true;
      console.error('the phone verification is still on:', error);
    });
  }
  collectScreenshots();
}
process.exit(failed ? 1 : 0);
