import { expect, type Locator, type Page } from '@playwright/test';
import {
  BODY_LENGTHS_FT,
  authCopy,
  companyAddressCopy,
  fleetCopy,
  loadsCopy,
  type BodyType,
  type LoadTruck,
  legalCopy,
  offersCopy,
  secondFactorCopy,
} from '@transport/shared';

import { DEMO_PASSWORD, users, type DemoUser } from './demo';
import { DEMO_ADMIN_TOTP_KEY, DEMO_LOGISTICS_TOTP_KEY, unusedCode } from './totp';

const f = authCopy.fields;

/**
 * On /segundo-factor (R5, D46): types a code of `key` (the demo admin's by
 * default) not used yet and waits to leave the page.
 */
export async function passSecondFactorOnWeb(
  page: Page,
  key: string = DEMO_ADMIN_TOTP_KEY,
  submit: string = secondFactorCopy.challenge.submit,
): Promise<void> {
  await expect(page).toHaveURL(/\/segundo-factor/u);
  await page.getByLabel(secondFactorCopy.codeLabel).fill(await unusedCode(key));
  await page.getByRole('button', { name: submit }).click();
  await expect(page).not.toHaveURL(/\/segundo-factor/u);
}

/**
 * Signs in on the web app ("Correo o teléfono") and waits to leave the
 * sign-in page; with `next`, it lands there instead of the role's home. The
 * demo admin (R5) and Logística (W2) also pass the second factor with the
 * seed's test keys.
 */
export async function signInOnWeb(
  page: Page,
  user: DemoUser | { email: string; password: string } | { phone: string; password: string },
  next?: string,
): Promise<void> {
  const { identifier, password } =
    typeof user === 'string'
      ? { identifier: users[user], password: DEMO_PASSWORD }
      : { identifier: 'email' in user ? user.email : user.phone, password: user.password };
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel(f.identifier).fill(identifier);
  await page.getByLabel(f.password, { exact: true }).fill(password);
  await page.getByRole('button', { name: authCopy.signIn.submit }).click();
  await expect(page).not.toHaveURL(/\/login/u);
  if (user === 'admin') await passSecondFactorOnWeb(page);
  if (user === 'logistica') await passSecondFactorOnWeb(page, DEMO_LOGISTICS_TOTP_KEY);
}

/**
 * Waits until React has hydrated `field`. On a page just loaded, hydration sets
 * the field back to its initial value: typing at that moment leaves both texts
 * in it (wave-w-web.spec.ts failed on CI with "CortaBodega 14…").
 */
export async function waitForHydration(field: Locator): Promise<void> {
  await expect
    .poll(() => field.evaluate((node) => Object.keys(node).some((k) => k.startsWith('__react'))))
    .toBe(true);
}

/**
 * On a negotiation page: accepts the carrier's pending offer, confirming it.
 * The success notice may be replaced by the "contracted" state as soon as the
 * page revalidates, so either one counts.
 *
 * It waits for the address of the negotiation first. The board of the load,
 * where "Negociar y chatear" is, has its own "Aceptar" on each offer: right
 * after the click on that link the board is still on screen, "Aceptar" opens
 * the board's confirmation, and that dialog goes away with the board when the
 * negotiation arrives (X15: return-trip.spec.ts timed out on CI waiting for
 * a button that was no longer there).
 */
export async function acceptPendingOffer(page: Page): Promise<void> {
  const actions = offersCopy.actions;
  await expect(page).toHaveURL(/\/negociaciones\//u);
  const confirm = page.getByRole('button', { name: actions.acceptConfirm });
  // A click that lands before the page hydrates opens nothing (seen on CI
  // after T2/T3): click "Aceptar" again until the dialog is open.
  await expect(async () => {
    if (!(await confirm.isVisible())) {
      await page.getByText(actions.accept, { exact: true }).click();
    }
    await expect(confirm).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await confirm.click();
  await expect(
    page.getByText(actions.accepted).or(page.getByText(offersCopy.negotiation.contracted)).first(),
  ).toBeVisible();
}

/** A tiny PDF, enough for the document upload (type and size are checked). */
export const SAMPLE_PDF = {
  name: 'documento.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  ),
};

/** The page of the INE in INE_QR_PHOTO: made up, of no credential. */
export const INE_QR_URL = 'https://qr.ine.mx/0000000000/PRUEBA';

/** A photo with the small QR of the back of an INE (D16-E4), which holds INE_QR_URL. */
export const INE_QR_PHOTO = {
  name: 'reverso.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAASgAAAEoAQAAAADDfFG0AAABNElEQVR42u3aS67CQAxE0dr/po0U2nb1D73hQ1yQ+LROJlZMuRMUf3kIhUKh/qfS+5GHSM96rqI2NUo3ng9XraJ2NWr6vD2FlK2iLkrZw8r6oj6p7NdQHoU6q3z19VtvozoVpuc1O35dRVh8ZoZeZxPUOzk1v2UwoDbVc5l9U8UpalWVmWM6y7OxjkNNqsKzqlnFFOqgckazJo4uKmpRraXcX9YUglpVpoDlp+qURG3KNpXTOTgNvCifanOGlXxoE+qkxsShnjzUDrUphe+aoj+FArWrms1kodqpilqV9W4Wc+ph1Dp/VTVlu6XrVYwfV3XVJ3/lauZYqo6a74o0VO2iUAelbtdMiKoz6qa8lPJcQN2UKhHC7lWi4nJ/yC6PSefeRnUqyKNUgToq/nmDQqG+UL0Aopx8HPIiDqYAAAAASUVORK5CYII=',
    'base64',
  ),
};

/** The page of the SAT in CSF_QR_PHOTO: made up (idCIF 00000000000), with the SAT's own RFC. */
export const CSF_QR_URL =
  'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=00000000000_SAT970701NN3';

/** A picture of the QR of a Constancia de Situación Fiscal (X1), which holds CSF_QR_URL. */
export const CSF_QR_PHOTO = {
  name: 'constancia-qr.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAANQAAADUCAAAAADBtVLEAAAC5ElEQVR42u3cS5KDMAwAUe5/aWaVTSq2WrYBi+lsMhUyxI8q/JFkjvOFr0OUKFGiRIkSJUqUKFGiRIkSJUqUKFG/D3Ren+Pf3//+/Nf/tM7xfYy2Q5SoSqje57/eW41sXZQIQdohSlQ1VOtHeiftdTy9c5OLRn5flKiKqNYN22pkC9bqWLLtECWqOopOeHvIqCMRJeqNqN7nrQlqb6IaDeB0kBclqiKKdgRXv98eTRIl6gLUcHA++sGJAfqxrIcoUYvyU6TT6CHo5DUbkFmSIBAl6iFUL7jfWtBFi7vWpHhVRyJK1I6oKDhJAy09cHSsdR5RoiqiaNKZDNg0oTDSEYkSVQ1FkmbZ5DYJYpICElGiqqFoQJ4GV8gFyyQcRImqiIoKezMFh3QxmCnIEiWqEoou2KIFYNQoOqldlkkUJeoBFL3Zo6BLNND2AjW9TTKiRFVDRYF9GpzJLgpJZzKVyBYlagNUZlMXTSrQwfX2KjJRoi5EkZt7tIBktjhyKjsvStTDKLJYpMUcI5vClq58RYl6EJUthMok76KLkumkRImqhCIPm4kSClEnRDcuixL1BhRpzJkolhpp+NJEtihRD6GioAmduJIJLZnEZgpVRInaGTXSkdAiETJwZ4KookTtjsoWXY0kBeg5yURZlKjdUaRjOOAD1FKDZ+KBoqJEVUTRG/cYeHgaKf6NNoiJElUBRTfhk8nomSh4pN9dlvUQJepm1Ezh1RkUQ9LOY/kGFlGiNkCNBjxpAIYk85ZnEkWJegBFkmM0mEIXj1HHJEpURdTMwrF345MBeWZDmChRu6LIRJYGHmkSm25uuWSRKErUDaiRySv9mwZssoEgUaJ2R9GJaRSQyUBosEeUqLeiDriBfyRZcA4U3YsSVREVBSbJTU0S5CfcWCZKVBUUKYaaLdI6J4qJRYmqhMoE6ntBzOjmj4Kf2QIRUaJ2RFV+iRIlSpQoUaJEiRIlSpQoUaJEiRL1z1F/p3+dCPHrjzQAAAAASUVORK5CYII=',
    'base64',
  ),
};

/**
 * The address of the company in a registration form (D57), with "Igual que el
 * domicilio fiscal": the fiscal address has to be typed before.
 */
export async function sameAddressAsFiscal(page: Page): Promise<void> {
  await page.getByRole('button', { name: companyAddressCopy.sameAsFiscal }).click();
  await expect(page.getByLabel(companyAddressCopy.label)).not.toHaveValue('');
}

/** Ticks the terms checkbox of a sign-up form (I1): no account is created without it. */
export async function acceptTermsOnWeb(page: Page): Promise<void> {
  await page.getByLabel(legalCopy.acceptTerms.label).check();
}

/**
 * Confirms the dialog an admin action opened (docs/plan-fulmis.md §2 V5: an
 * action with an effect on money or on accounts asks first): presses the
 * dialog's own button, named `label`.
 */
export async function confirmDialog(page: Page, label: string): Promise<void> {
  await page.getByRole('alertdialog').getByRole('button', { name: label, exact: true }).click();
}

/**
 * The part of the client's load form about the unit and the insurance (N2):
 * every field here is required.
 */
export async function fillLoadUnit(
  page: Page,
  unit: { truck: LoadTruck; body: BodyType; feet: number; axles: string; declaredValue: string },
): Promise<void> {
  const lf = loadsCopy.form;
  await page.getByLabel(lf.truck, { exact: true }).selectOption(unit.truck);
  await page.getByLabel(lf.bodyType, { exact: true }).selectOption(unit.body);
  const length = page.getByLabel(lf.length, { exact: true });
  if ((BODY_LENGTHS_FT as readonly number[]).includes(unit.feet)) {
    await length.selectOption(String(unit.feet));
  } else {
    await length.selectOption({ label: fleetCopy.units.lengthOther });
    await page.getByLabel(fleetCopy.units.lengthOtherLabel).fill(String(unit.feet));
  }
  await page.getByLabel(lf.axles, { exact: true }).selectOption(unit.axles);
  await page.getByLabel(lf.declaredValue).fill(unit.declaredValue);
}
