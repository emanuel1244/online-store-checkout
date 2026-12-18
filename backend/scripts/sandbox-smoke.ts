/**
 * Manual end-to-end check against the REAL payment Sandbox (not part of the automated test suite).
 * Requires the API running locally (npm run start:dev) and backend/.env with Sandbox keys.
 *
 *   npx ts-node scripts/sandbox-smoke.ts
 *
 * Uses the documented Sandbox cards: 4242 4242 4242 4242 (approved), 4111 1111 1111 1111 (declined).
 * Card data goes only to the provider's tokenization endpoint, exactly as the browser does.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const env = Object.fromEntries(
  readFileSync(join(__dirname, '..', '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const API = process.env.API_URL ?? `http://localhost:${env.PORT ?? 3000}/api`;

// Manual script that prints untyped JSON from two different APIs; a loose type keeps it short.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonBody = any;

const json = async (url: string, init?: RequestInit): Promise<{ status: number; body: JsonBody }> => {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  return { status: response.status, body: await response.json().catch(() => null) };
};

const tokenize = async (number: string): Promise<string> => {
  const { status, body } = await json(`${env.PAYMENT_API_URL}/tokens/cards`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.PAYMENT_PUBLIC_KEY}` },
    body: JSON.stringify({ number, cvc: '123', exp_month: '12', exp_year: '29', card_holder: 'Prueba Sandbox' }),
  });
  if (status >= 300) throw new Error(`Tokenization failed: ${status} ${JSON.stringify(body?.error ?? body)}`);
  return body.data.id;
};

const scenario = async (label: string, card: string): Promise<void> => {
  const products = await json(`${API}/products`);
  const product = products.body[0];
  const before = product.availableStock;
  const customer = await json(`${API}/customers`, {
    method: 'POST',
    body: JSON.stringify({ fullName: 'Prueba Sandbox', email: 'sandbox.tester@example.com', phone: '3001234567' }),
  });
  const tx = await json(`${API}/transactions`, {
    method: 'POST',
    body: JSON.stringify({
      productId: product.id,
      customerId: customer.body.id,
      quantity: 1,
      shipping: { recipientName: 'Prueba Sandbox', address: 'Calle 10 # 43-12', city: 'Medellín', department: 'Antioquia', phone: '3001234567' },
    }),
  });
  const tokens = await json(`${API}/payments/acceptance-tokens`);
  const cardToken = await tokenize(card);
  const paid = await json(`${API}/payments`, {
    method: 'POST',
    body: JSON.stringify({
      reference: tx.body.reference,
      cardToken,
      installments: 1,
      acceptanceToken: tokens.body.acceptanceToken,
      personalDataAuthToken: tokens.body.personalDataAuthToken,
    }),
  });
  let status = paid.body?.status;
  for (let i = 0; i < 10 && status === 'PENDING'; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    status = (await json(`${API}/payments/${tx.body.reference}`)).body.status;
  }
  const after = (await json(`${API}/products/${product.id}/inventory`)).body.availableStock;
  console.log(
    `${label}: HTTP ${paid.status}, status=${status}, total=${tx.body.totalAmountInCents}, stock ${before} -> ${after}` +
      (paid.status >= 300 ? ` error=${JSON.stringify(paid.body)}` : ''),
  );
};

(async () => {
  await scenario('Tarjeta 4242 (aprobada)', '4242424242424242');
  await scenario('Tarjeta 4111 (rechazada)', '4111111111111111');
})().catch((error: Error) => {
  console.error(`Smoke test failed: ${error.message}`);
  process.exitCode = 1;
});
