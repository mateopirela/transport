import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import { carrierWebCopy, freightCopy, sharedDocumentsCopy } from '@transport/shared';

import { carrierName, ids } from '../support/demo';
import { signInOnAws } from './accounts';

// Rehearsal of the cutover in staging (AWS11, docs/runbook-corte-aws.md §3):
// the web on Amplify with every backend on AWS (Cognito, PostgREST on
// Fargate, Aurora with a copy of the demo seed made by infra/datacopy). The
// same walks as profiles.spec.ts, reduced to what proves the stack: each
// profile signs in with Cognito, its pages read through PostgREST, and RLS
// in Aurora keeps each one to its own data. Read only.
//
// With E2E_SCREENSHOTS_DIR set, each step leaves a full-page screenshot.

const shotsDir = process.env.E2E_SCREENSHOTS_DIR?.trim();

async function shot(page: Page, name: string): Promise<void> {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: join(shotsDir, `${name}.png`), fullPage: true });
}

const nav = carrierWebCopy.nav;

test('anonymous: a protected page asks to sign in', async ({ page }) => {
  await page.goto('/cliente');
  await expect(page).toHaveURL(/\/login\?next=%2Fcliente/u);
  await shot(page, 'aws-1-anonimo');
});

test('Cliente: signs in with Cognito and reads her trip from Aurora', async ({ page }) => {
  await signInOnAws(page, 'ana');
  await expect(page).toHaveURL(/\/cliente/u);
  await shot(page, 'aws-2-cliente-inicio');

  await page.goto(`/cliente/viajes/${ids.unloadingTrip}`);
  await expect(page.getByText(carrierName).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: sharedDocumentsCopy.client.title })).toBeVisible();
  await shot(page, 'aws-3-cliente-viaje');

  // Luis's load is not hers: no row comes back, so the page shows the not
  // found screen. The status is 200, not 404: the route has a loading.tsx,
  // so the response is already streaming when notFound() runs (the first
  // rehearsal on AWS checked the status and failed on that).
  await page.goto(`/cliente/cargas/${ids.returnLoad}`);
  await expect(page.getByText('This page could not be found.')).toBeVisible();
  await expect(page.getByText('Alimentos de Occidente')).toHaveCount(0);
});

test('Gerente: the whole company and Cobranza', async ({ page }) => {
  await signInOnAws(page, 'jorge');
  await expect(page).toHaveURL(/\/transportista/u);
  await expect(page.getByRole('link', { name: freightCopy.collections.title })).toBeVisible();
  await page.getByRole('link', { name: nav.fleet, exact: true }).click();
  for (const unit of ['TRN-01', 'CS53-01', 'RF53-01']) {
    await expect(page.getByText(unit).first()).toBeVisible();
  }
  await shot(page, 'aws-4-gerente-flota');
});

test('Coordinadores: each one sees only their business unit', async ({ page, browser }) => {
  await signInOnAws(page, 'andrea');
  await page.getByRole('link', { name: nav.fleet, exact: true }).click();
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await expect(page.getByText('RF53-01')).toHaveCount(0);
  await page.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await expect(page.getByText('CS53-01').first()).toBeVisible();
  await shot(page, 'aws-5-coordinadora-viaje');

  const hector = await browser.newPage();
  await signInOnAws(hector, 'hector');
  await hector.goto('/transportista/flota/unidades');
  await expect(hector.getByText('RF53-01').first()).toBeVisible();
  await expect(hector.getByText('CS53-01')).toHaveCount(0);
  await hector.goto(`/transportista/viajes/${ids.unloadingTrip}`);
  await expect(hector.getByText(carrierWebCopy.trips.errors.notFound)).toBeVisible();
  await shot(hector, 'aws-6-coordinador-sin-acceso');
  await hector.close();
});

test('Hombre-camión: his own truck only', async ({ page }) => {
  await signInOnAws(page, 'jose');
  await expect(page).toHaveURL(/\/transportista/u);
  await page.getByRole('link', { name: nav.fleet, exact: true }).click();
  await expect(page.getByText('JSM-01').first()).toBeVisible();
  await expect(page.getByText('CS53-01')).toHaveCount(0);
  await shot(page, 'aws-7-hombre-camion-flota');
});

// The web never checks a token's signature itself: PostgREST does, with the
// pool's JWKS (AWS8). A cookie with a token for Ana that Cognito never signed
// must get no viewer and no data, only the sign-in page.
const ANA_USER_ID = '5eed0001-0000-4000-8000-000000000002';

test('a forged Cognito session gets no data', async ({ page, context, baseURL }) => {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const forged = [
    part({ alg: 'RS256', kid: 'forged' }),
    part({
      token_use: 'access',
      role: 'authenticated',
      app_user_id: ANA_USER_ID,
      aal: 'aal1',
      exp: now + 3600,
      auth_time: now,
    }),
    'forged-signature',
  ].join('.');
  const url = baseURL ?? '';
  await context.addCookies([
    {
      name: 'transport-cognito-session',
      value: encodeURIComponent(JSON.stringify({ accessToken: forged, expiresAt: now + 3600 })),
      url,
    },
    { name: 'transport-cognito-refresh', value: 'forged-refresh-token', url },
  ]);
  await page.goto('/cliente');
  await expect(page).toHaveURL(/\/login/u);
  await page.goto(`/cliente/viajes/${ids.unloadingTrip}`);
  await expect(page).toHaveURL(/\/login/u);
  await expect(page.getByText(carrierName)).toHaveCount(0);
});
