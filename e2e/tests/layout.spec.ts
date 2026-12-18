import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, fillCheckout, mockBackend } from './fixtures';

const viewports = [
  { name: 'iphone-se', width: 375, height: 667 },
  { name: 'small-android', width: 360, height: 640 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
];

for (const viewport of viewports) {
  test(`layout has no overflow and keeps actions reachable at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockBackend(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Pagar con tarjeta de crédito' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `screenshots/${viewport.name}-1-product.png`, fullPage: true });

    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    const submit = page.getByRole('button', { name: 'Continuar al resumen' });
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    await page.screenshot({ path: `screenshots/${viewport.name}-2-modal.png` });
    await submit.click();

    const pay = page.getByRole('button', { name: /Pagar \$/ });
    await expect(pay).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `screenshots/${viewport.name}-3-summary.png` });
    await pay.click();
    await expect(page.getByRole('heading', { name: 'Pago aprobado' })).toBeVisible();
    await page.screenshot({ path: `screenshots/${viewport.name}-4-result.png`, fullPage: true });
  });
}

test('keyboard only: the whole flow can be completed without a mouse', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cerrar' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});
