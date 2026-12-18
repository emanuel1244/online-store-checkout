import { Page, Route, expect } from '@playwright/test';

export const product = {
  id: '6f1d2c3a-1b2c-4d5e-8f90-1a2b3c4d5e01',
  name: 'Audífonos inalámbricos ANC',
  description: 'Audífonos over-ear con cancelación activa de ruido y 30 horas de batería.',
  priceInCents: 28_990_000,
  imageUrl: '/images/products/headphones.webp',
  availableStock: 10,
};

export const transaction = (status: string, overrides: Record<string, unknown> = {}) => ({
  reference: 'TX-E2E-0001',
  status,
  statusMessage: null,
  productId: product.id,
  productName: product.name,
  quantity: 1,
  amountInCents: 28_990_000,
  baseFeeInCents: 500_000,
  shippingCostInCents: 1_000_000,
  totalAmountInCents: 30_490_000,
  currency: 'COP',
  orderId: 'o1',
  deliveryId: 'd1',
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
  createdAt: new Date().toISOString(),
  ...overrides,
});

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export interface MockOptions {
  stock?: number;
  stockAfter?: number;
  createStatus?: number;
  createBody?: unknown;
  payStatus?: number;
  payResult?: string;
  statusSequence?: string[];
  tokenizeOffline?: boolean;
}

/** Intercepts the backend API and the provider tokenization endpoint. Records calls for assertions. */
export async function mockBackend(page: Page, options: MockOptions = {}) {
  const calls = { pay: 0, tokenize: 0, transactions: 0, productLoads: 0, backendBodies: [] as string[] };
  let paid = false;
  const sequence = [...(options.statusSequence ?? [])];

  await page.route('**/tokens/cards', async (route) => {
    calls.tokenize++;
    if (options.tokenizeOffline) return route.abort('internetdisconnected');
    return json(route, { status: 'CREATED', data: { id: 'tok_test_e2e_1', brand: 'VISA' } }, 201);
  });

  // Only backend calls: a glob like **/api/** would also catch Vite source modules (/src/api/*.ts).
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData();
    if (body) calls.backendBodies.push(body);

    if (url.pathname === '/api/products') {
      calls.productLoads++;
      const stock = paid && options.stockAfter !== undefined ? options.stockAfter : (options.stock ?? product.availableStock);
      return json(route, [{ ...product, availableStock: stock }]);
    }
    if (url.pathname === '/api/payments/acceptance-tokens') {
      return json(route, {
        acceptanceToken: 'acc',
        acceptancePermalink: 'https://example.com/terminos.pdf',
        personalDataAuthToken: 'pda',
        personalDataAuthPermalink: 'https://example.com/datos.pdf',
      });
    }
    if (url.pathname === '/api/customers') return json(route, { id: 'c1', fullName: 'Ana Gómez' }, 201);
    if (url.pathname === '/api/transactions') {
      calls.transactions++;
      return json(route, options.createBody ?? transaction('PENDING'), options.createStatus ?? 201);
    }
    if (url.pathname === '/api/payments' && request.method() === 'POST') {
      calls.pay++;
      await new Promise((r) => setTimeout(r, 600));
      if (options.payStatus && options.payStatus >= 300) return json(route, { error: 'PAYMENT_PROVIDER_UNAVAILABLE' }, options.payStatus);
      paid = true;
      return json(route, transaction(options.payResult ?? 'APPROVED'), 201);
    }
    if (url.pathname.startsWith('/api/payments/')) {
      const status = sequence.length > 1 ? (sequence.shift() as string) : (sequence[0] ?? options.payResult ?? 'APPROVED');
      return json(route, transaction(status));
    }
    return route.fulfill({ status: 404 });
  });

  return calls;
}

export async function fillCheckout(page: Page, cardNumber = '4242 4242 4242 4242') {
  await page.getByLabel('Número de tarjeta').fill(cardNumber);
  await page.getByLabel('Vencimiento').fill('12/29');
  await page.getByLabel('CVC').fill('123');
  await page.getByLabel('Nombre del titular').fill('Ana Gomez');
  await page.getByLabel('Nombre de quien recibe').fill('Ana Gómez');
  await page.getByLabel('Correo electrónico').fill('ana.e2e@example.com');
  await page.getByLabel('Teléfono').fill('3001234567');
  await page.getByLabel('Dirección').fill('Calle 10 # 43-12');
  await page.getByLabel('Departamento').selectOption('Antioquia');
  await page.getByLabel('Ciudad').fill('Medellín');
  await page.getByRole('checkbox', { name: /términos y condiciones/ }).check();
  await page.getByRole('checkbox', { name: /datos personales/ }).check();
}

export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
