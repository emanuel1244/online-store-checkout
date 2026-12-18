import { INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { PAYMENT_GATEWAY } from '../../src/domain/ports/payment-gateway.port';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { ok } from '../../src/shared/result';
import { seedProducts } from '../../prisma/seed-data';
import { FakeGateway, providerTx } from '../unit/fakes';
import { resetDatabase } from './database';
import { createHttpApp, testEnv } from './http-env';

const [headphones] = seedProducts;
const TOTAL = headphones.priceInCents + 1_500_000;
const shipping = { recipientName: 'Ana Gómez', address: 'Calle 10 # 43-12', city: 'Medellín', department: 'Antioquia', phone: '3001234567' };

let app: INestApplication;
let http: ReturnType<typeof request>;
const gateway = new FakeGateway();

const stock = async () => (await http.get(`/api/products/${headphones.id}/inventory`)).body.availableStock;

const newTransaction = async (): Promise<string> => {
  const customer = await http.post('/api/customers').send({ fullName: 'Ana Gómez', email: 'ana@example.com', phone: '3001234567' });
  const tx = await http.post('/api/transactions').send({ productId: headphones.id, customerId: customer.body.id, quantity: 1, shipping }).expect(201);
  return tx.body.reference;
};

const pay = (reference: string) =>
  http.post('/api/payments').send({ reference, cardToken: 'tok_test_12345', installments: 1, acceptanceToken: 'acc', personalDataAuthToken: 'pda' });

const signedEvent = (reference: string, status: string, providerId = 'prov-1') => {
  const timestamp = Math.floor(Date.now() / 1000);
  const checksum = createHash('sha256').update(`${providerId}${status}${TOTAL}${timestamp}${testEnv.PAYMENT_EVENTS_SECRET}`).digest('hex');
  return {
    event: 'transaction.updated',
    data: { transaction: { id: providerId, reference, status, amount_in_cents: TOTAL } },
    environment: 'test',
    signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum },
    timestamp,
  };
};

beforeAll(async () => {
  app = await createHttpApp((builder) => builder.overrideProvider(PAYMENT_GATEWAY).useValue(gateway));
  http = request(app.getHttpServer());
});

beforeEach(async () => {
  gateway.createResponses = [];
  gateway.getResponses = [];
  gateway.requests.length = 0;
  await resetDatabase(app.get(PrismaService));
});

afterAll(() => app.close());

describe('Payments API', () => {
  it('returns the acceptance contracts', async () => {
    const res = await http.get('/api/payments/acceptance-tokens').expect(200);
    expect(res.body).toEqual(expect.objectContaining({ acceptanceToken: 'acc', personalDataAuthToken: 'pda' }));
  });

  it('approved payment: charges the server total, confirms the order and keeps the unit sold', async () => {
    const reference = await newTransaction();
    gateway.createResponses.push(ok(providerTx('PENDING', { reference, amountInCents: TOTAL })));
    gateway.getResponses.push(ok(providerTx('APPROVED', { reference, amountInCents: TOTAL })));

    const res = await pay(reference).expect(201);

    expect(res.body.status).toBe('APPROVED');
    expect(gateway.requests[0]).toMatchObject({ reference, amountInCents: TOTAL, customerEmail: 'ana@example.com' });
    expect(await stock()).toBe(headphones.stock - 1);
    const order = await http.get(`/api/orders/${res.body.orderId}`);
    expect(order.body.status).toBe('CONFIRMED');
  });

  it('declined payment: stock is released', async () => {
    const reference = await newTransaction();
    gateway.createResponses.push(ok(providerTx('DECLINED', { reference, amountInCents: TOTAL })));
    expect((await pay(reference).expect(201)).body.status).toBe('DECLINED');
    expect(await stock()).toBe(headphones.stock);
  });

  it('rejects a second payment for the same reference (double click)', async () => {
    const reference = await newTransaction();
    gateway.createResponses.push(ok(providerTx('APPROVED', { reference, amountInCents: TOTAL })));
    await pay(reference).expect(201);
    const second = await pay(reference).expect(409);
    expect(second.body.error).toBe('TRANSACTION_NOT_PAYABLE');
    expect(gateway.requests).toHaveLength(1);
  });

  it('pending payment is reconciled later through GET /api/payments/:reference', async () => {
    const reference = await newTransaction();
    gateway.createResponses.push(ok(providerTx('PENDING', { reference, amountInCents: TOTAL })));
    expect((await pay(reference).expect(201)).body.status).toBe('PENDING');

    gateway.getResponses.push(ok(providerTx('APPROVED', { reference, amountInCents: TOTAL })));
    expect((await http.get(`/api/payments/${reference}`).expect(200)).body.status).toBe('APPROVED');
  });

  it('validates the payment payload', async () => {
    const reference = await newTransaction();
    await http.post('/api/payments').send({ reference, cardToken: '4242424242424242', installments: 1, acceptanceToken: 'a', personalDataAuthToken: 'b' }).expect(400);
    await http.post('/api/payments').send({ reference: 'TX-UNKNOWN-REFERENCE', cardToken: 'tok_test_12345', installments: 1, acceptanceToken: 'a', personalDataAuthToken: 'b' }).expect(404);
    await http.get('/api/payments/TX-UNKNOWN').expect(404);
  });
});

describe('Payment webhook', () => {
  it('applies a signed event once; repeated deliveries are acknowledged without effects', async () => {
    const reference = await newTransaction();
    const event = signedEvent(reference, 'APPROVED');

    const first = await http.post('/api/webhooks/payments').send(event).expect(200);
    const again = await http.post('/api/webhooks/payments').set('X-Event-Checksum', event.signature.checksum).send(event).expect(200);

    expect(first.body).toEqual({ received: true, applied: true });
    expect(again.body).toEqual({ received: true, applied: false });
    expect(await stock()).toBe(headphones.stock - 1);
    expect((await http.get(`/api/transactions/${reference}`)).body.status).toBe('APPROVED');
  });

  it('rejects forged events with 401', async () => {
    const reference = await newTransaction();
    const forged = { ...signedEvent(reference, 'APPROVED'), signature: { properties: ['transaction.id'], checksum: 'f'.repeat(64) } };
    await http.post('/api/webhooks/payments').send(forged).expect(401);
    expect((await http.get(`/api/transactions/${reference}`)).body.status).toBe('PENDING');
  });

  it('acknowledges events for unknown references without retry loops', async () => {
    const res = await http.post('/api/webhooks/payments').send(signedEvent('TX-NOT-OURS-0001', 'APPROVED')).expect(200);
    expect(res.body).toEqual({ received: true, ignored: 'TRANSACTION_NOT_FOUND' });
  });
});
