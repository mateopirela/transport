import { readFileSync } from 'node:fs';

import { defineConfig, devices } from '@playwright/test';

// Rehearsal on AWS (AWS11, docs/runbook-corte-aws.md): the specs of aws/
// against the web on Amplify in the staging account, with Cognito, PostgREST
// and Aurora holding a copy of the demo seed. .github/workflows/
// aws-rehearsal.yml runs them; nothing is started locally. The writing
// specs (AWS18) leave messages, a file and a company in staging: each
// rehearsal starts from a new copy of the seed.

const baseURL = process.env.E2E_BASE_URL?.trim();
if (!baseURL) throw new Error('Set E2E_BASE_URL to the Amplify URL of the rehearsal.');

// The staging web asks for an access password (AWS16): the file where
// scripts/amplify-web-access.sh left it. Only sent to the web's own origin.
const accessFile = process.env.E2E_WEB_ACCESS_FILE?.trim();

export default defineConfig({
  testDir: './aws',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  // The first request can wake the paused staging database.
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-aws' }]]
    : [['list']],
  use: {
    baseURL,
    ...(accessFile
      ? {
          httpCredentials: {
            username: 'transport',
            password: readFileSync(accessFile, 'utf8'),
            origin: new URL(baseURL).origin,
          },
        }
      : {}),
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    // No traces: they would keep the typed rehearsal passwords, and the report
    // is uploaded as an artifact. Screenshots are enough.
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
