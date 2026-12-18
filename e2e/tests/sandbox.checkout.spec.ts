import { expect, test } from '@playwright/test';
import { fillCheckout } from './fixtures';

/**
 * REAL integration: real backend, PostgreSQL and the payment provider Sandbox.
 * Requirements: docker compose up, `npm run start:dev` in backend, frontend/.env with the Sandbox public key.
 * Uses the documented Sandbox cards; no real money is involved.
 */
const stockOf = async (page: import('@playwright/test').Page, name: string): Promise<number> => {
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
  const text = await card.getByText(/unidad(es)? disponibles?|Agotado/).innerText();
  return text === 'Agotado' ? 0 : Number(text.split(' ')[0]);
};

test.describe('Checkout against the real payment Sandbox', () => {
  for (const scenario of [
    { card: '4242 4242 4242 4242', title: 'Pago aprobado', stockDelta: -1 },
    { card: '4111 1111 1111 1111', title: 'Pago rechazado', stockDelta: 0 },
  ]) {
    test(`${scenario.card} -> ${scenario.title}`, async ({ page }) => {
      await page.goto('/');
      const first = page.getByRole('article').first();
      const name = await first.getByRole('heading').innerText();
      const before = await stockOf(page, name);
      test.skip(before === 0, 'Product sold out in the local database');

      await first.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
      await fillCheckout(page, scenario.card);
      await page.getByRole('button', { name: 'Continuar al resumen' }).click();
      await expect(page.getByRole('heading', { name: 'Resumen de tu compra' })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: /Pagar \$/ }).click();

      await expect(page.getByRole('heading', { name: scenario.title })).toBeVisible({ timeout: 45_000 });
      const reference = await page.getByText(/^TX-/).innerText();
      await page.getByRole('button', { name: 'Volver a la tienda' }).click();
      await expect.poll(() => stockOf(page, name)).toBe(before + scenario.stockDelta);
      test.info().annotations.push({ type: 'reference', description: reference });
    });
  }
});
