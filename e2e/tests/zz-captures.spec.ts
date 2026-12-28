import { expect, test, type Locator, type Page } from '@playwright/test';

import { signInAs } from '../support/actors';
import { ids } from '../support/demo';
import { signInOnWeb } from '../support/web';

// Throwaway: before and after pictures of Z1 with made-up demo data.
const phase = process.env.PHASE ?? 'despues';
const after = phase === 'despues';
const dir = `captures/${phase}`;

async function shot(page: Page, name: string, target?: Locator): Promise<void> {
  for (const [tag, width, height] of [
    ['pc', 1280, 860],
    ['cel', 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    if (target) {
      await target.evaluate((node) => {
        window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - 90);
      });
      await page.waitForTimeout(300);
    }
    await page.screenshot({ path: `${dir}/${name}-${tag}.png`, animations: 'disabled' });
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect.soft(wide, `${name} ${tag} overflows`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 860 });
}

const file = `/logistica/directorio/${ids.regiosCompany}`;
const ratings: [string, number, string][] = [
  ['03', 3, 'Llegó dos horas tarde a recoger.'],
  ['05', 2, 'Nadie contestó el teléfono en el camino.'],
  ['06', 3, 'Bien la entrega, tarde la recolección.'],
  ['07', 2, 'La unidad llegó sin lona.'],
  ['08', 2, 'Otra vez tarde, y sin avisar.'],
];

test('Z1', async ({ page }) => {
  await signInOnWeb(page, 'logistica');
  await page.goto('/logistica/equipo');
  await shot(page, 'z1-equipo');
  if (after) {
    const form = page.getByTestId('hold-policy-form');
    await shot(page, 'z1-regla', page.locator('#pausa-por-calificacion'));
    await form.getByLabel('Promedio mínimo (estrellas)').fill('7');
    await form.getByLabel('Evaluaciones necesarias').fill('0');
    await form.getByRole('button', { name: 'Guardar pausa por calificación' }).click();
    await expect(form.getByText('Escribe un promedio de 1 a 5')).toBeVisible();
    await shot(page, 'z1-regla-error', page.locator('#pausa-por-calificacion'));
  }
  const ana = await signInAs('ana');
  for (const [n, stars, comment] of ratings) {
    const { error } = await ana.rpc('rate_trip', {
      p_trip_id: `5eed0008-0000-4000-8000-0000000000${n}`,
      p_subject: 'carrier',
      p_subject_id: ids.regiosCompany,
      p_stars: stars,
      p_comment: comment,
    });
    if (error) throw new Error(error.message);
  }
  await page.goto(file);
  await shot(page, 'z1-ficha', page.getByTestId('carrier-standing'));
  if (!after) return;
  await page.goto('/logistica/notificaciones');
  await shot(page, 'z1-aviso');
  await page.goto('/logistica/directorio');
  await shot(page, 'z1-directorio');
  await page.goto(file);
  const standing = page.getByTestId('carrier-standing');
  await page.setViewportSize({ width: 390, height: 844 });
  await standing.getByRole('button', { name: 'Reanudar publicación' }).evaluate((node) => {
    node.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/z1-ficha-pausa-cel.png`, animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 860 });
  await standing.getByRole('button', { name: 'Reanudar publicación' }).click();
  await shot(page, 'z1-reanudar');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reanudar', exact: true }).click();
  await expect(standing.getByRole('button', { name: 'Detener publicación' })).toBeVisible();
  await shot(page, 'z1-ficha-reanudada', standing);
});
