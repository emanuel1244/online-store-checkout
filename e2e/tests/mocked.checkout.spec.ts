import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, fillCheckout, mockBackend, product } from './fixtures';

/** Runs on the iPhone SE viewport (375x667), the minimum size required. */
test.describe('Checkout flow with mocked API (iPhone SE)', () => {
  test('approved payment: five screens, inventory refreshed at the end', async ({ page }) => {
    const calls = await mockBackend(page, { stockAfter: 9 });
    await page.goto('/');

    // Screen 1
    await expect(page.getByRole('heading', { name: product.name })).toBeVisible();
    await expect(page.getByText('10 unidades disponibles')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();

    // Screen 2
    const dialog = page.getByRole('dialog', { name: 'Datos de pago y entrega' });
    await expect(dialog).toBeVisible();
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await expect(page.getByText('Ingresa el número de la tarjeta.')).toBeVisible();
    await fillCheckout(page);
    await expect(page.getByRole('img', { name: 'Visa' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();

    // Screen 3
    const sheet = page.getByRole('region', { name: 'Resumen de la compra' });
    await expect(sheet.getByText('$ 304.900', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Visa terminada en 4242')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await sheet.getByRole('button', { name: 'Pagar $ 304.900' }).click();

    // Screen 4
    await expect(page.getByRole('heading', { name: 'Pago aprobado' })).toBeVisible();
    await expect(page.getByText('TX-E2E-0001')).toBeVisible();

    // Screen 5
    await page.getByRole('button', { name: 'Volver a la tienda' }).click();
    await expect(page.getByText('9 unidades disponibles')).toBeVisible();

    expect(calls.tokenize).toBe(1);
    expect(calls.backendBodies.join()).not.toContain('4242424242424242');
    const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
    expect(stored).not.toContain('4242');
    expect(stored).not.toContain('tok_test_e2e_1');
  });

  test('declined payment: stock does not change', async ({ page }) => {
    await mockBackend(page, { payResult: 'DECLINED', stockAfter: 10 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page, '4111 1111 1111 1111');
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await page.getByRole('button', { name: /Pagar \$/ }).click();
    await expect(page.getByRole('heading', { name: 'Pago rechazado' })).toBeVisible();
    await page.getByRole('button', { name: 'Volver a la tienda' }).click();
    await expect(page.getByText('10 unidades disponibles')).toBeVisible();
  });

  test('pending payment: result updates when the backend confirms', async ({ page }) => {
    await mockBackend(page, { payResult: 'PENDING', statusSequence: ['PENDING', 'PENDING', 'APPROVED'] });
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await page.getByRole('button', { name: /Pagar \$/ }).click();
    await expect(page.getByRole('heading', { name: 'Pago en verificación' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pago aprobado' })).toBeVisible({ timeout: 15_000 });
  });

  test('connection error while paying: clear message and card requested again', async ({ page }) => {
    await mockBackend(page, { payStatus: 503 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await page.getByRole('button', { name: /Pagar \$/ }).click();
    await expect(page.getByRole('alert')).toContainText('pasarela de pagos no responde');
    await expect(page.getByRole('button', { name: 'Ingresar datos de la tarjeta' })).toBeVisible();
  });

  test('connection error while tokenizing the card', async ({ page }) => {
    await mockBackend(page, { tokenizeOffline: true });
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await expect(page.getByRole('alert')).toContainText('Revisa tu conexión');
  });

  test('insufficient stock: sold-out product cannot be bought and race is reported', async ({ page }) => {
    await mockBackend(page, { createStatus: 409, createBody: { statusCode: 409, error: 'INSUFFICIENT_STOCK' } });
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await expect(page.getByRole('alert')).toContainText('Ya no hay unidades suficientes');
  });

  test('sold-out product shows a disabled button', async ({ page }) => {
    await mockBackend(page, { stock: 0 });
    await page.goto('/');
    await expect(page.getByText('Agotado')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sin existencias' })).toBeDisabled();
  });

  test('duplicate requests: double click on pay sends a single payment', async ({ page }) => {
    const calls = await mockBackend(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    const pay = page.getByRole('button', { name: /Pagar \$/ });
    await pay.dblclick();
    await expect(page.getByRole('heading', { name: 'Pago aprobado' })).toBeVisible();
    expect(calls.pay).toBe(1);
  });

  test('reload on the summary keeps progress and asks for the card again', async ({ page }) => {
    await mockBackend(page, { payResult: 'PENDING' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Pagar con tarjeta de crédito' }).click();
    await fillCheckout(page);
    await page.getByRole('button', { name: 'Continuar al resumen' }).click();
    await expect(page.getByRole('heading', { name: 'Resumen de tu compra' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Resumen de tu compra' })).toBeVisible();
    await expect(page.getByText('$ 304.900').first()).toBeVisible();
    await page.getByRole('button', { name: 'Ingresar datos de la tarjeta' }).click();
    await expect(page.getByLabel('Correo electrónico')).toHaveValue('ana.e2e@example.com');
    await expect(page.getByLabel('Número de tarjeta')).toHaveValue('');
  });
});
