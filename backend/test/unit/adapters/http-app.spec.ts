import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { NewCustomer } from '../../../src/domain/entities/customer';
import { Errors } from '../../../src/domain/errors/domain-error';
import { err, ok } from '../../../src/shared/result';
import { FakeGateway, InMemoryCustomers, InMemoryProducts, InMemoryTransactions, buildProduct, providerTx } from '../fakes';

/** HTTP layer with the real Nest pipeline (validation, filters, guards) and in-memory doubles: no database. */
const env = {
  DATABASE_URL: 'postgresql://unused',
  CORS_ORIGINS: 'http://localhost:5173',
  PAYMENT_API_URL: 'https://sandbox.invalid/v1',
  PAYMENT_PUBLIC_KEY: 'pub_test_unit',
  PAYMENT_PRIVATE_KEY: 'prv_test_unit',
  PAYMENT_EVENTS_SECRET: 'test_events_unit',
  PAYMENT_INTEGRITY_SECRET: 'test_integrity_unit',
  PAYMENT_POLL_ATTEMPTS: '1',
  PAYMENT_POLL_INTERVAL_MS: '0',
  RUN_SCHEDULER: 'false',
};

const PRODUCT_ID = '6f1d2c3a-1b2c-4d5e-8f90-1a2b3c4d5e01';
const MISSING_ID = '6f1d2c3a-1b2c-4d5e-8f90-000000000000';
const TOTAL = 25_000_000 + 1_500_000;
const shipping = { recipientName: 'Ana Gómez', address: 'Calle 10 # 43-12', city: 'Medellín', department: 'Antioquia', phone: '3001234567' };

class UuidCustomers extends InMemoryCustomers {
  async upsertByEmail(customer: NewCustomer) {
    const existing = this.items.find((c) => c.email === customer.email);
    if (existing) return existing;
    const created = { id: randomUUID(), ...customer };
    this.items.push(created);
    return created;
  }
}

let app: INestApplication;
let http: ReturnType<typeof request>;
let products: InMemoryProducts;
let customers: UuidCustomers;
let transactions: InMemoryTransactions;
let gateway: FakeGateway;
const prisma = { isHealthy: jest.fn(async () => true), onModuleDestroy: jest.fn(), $disconnect: jest.fn() };

beforeEach(async () => {
  Object.assign(process.env, env);
  const { AppModule } = await import('../../../src/app.module');
  const { configureApp } = await import('../../../src/infrastructure/http/configure-app');
  const { PrismaService } = await import('../../../src/infrastructure/database/prisma.service');
  const { PRODUCT_REPOSITORY } = await import('../../../src/domain/ports/product-repository.port');
  const { CUSTOMER_REPOSITORY } = await import('../../../src/domain/ports/customer-repository.port');
  const { TRANSACTION_REPOSITORY } = await import('../../../src/domain/ports/transaction-repository.port');
  const { PAYMENT_GATEWAY } = await import('../../../src/domain/ports/payment-gateway.port');

  products = new InMemoryProducts([buildProduct({ id: PRODUCT_ID, availableStock: 2 })]);
  customers = new UuidCustomers([]);
  transactions = new InMemoryTransactions(products, customers);
  gateway = new FakeGateway();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService).useValue(prisma)
    .overrideProvider(PRODUCT_REPOSITORY).useValue(products)
    .overrideProvider(CUSTOMER_REPOSITORY).useValue(customers)
    .overrideProvider(TRANSACTION_REPOSITORY).useValue(transactions)
    .overrideProvider(PAYMENT_GATEWAY).useValue(gateway)
    .compile();
  app = configureApp(moduleRef.createNestApplication());
  await app.init();
  http = request(app.getHttpServer());
});

afterEach(() => app.close());

const newCustomer = async () =>
  (await http.post('/api/customers').send({ fullName: 'Ana Gómez', email: 'ana@example.com', phone: '3001234567' }).expect(201)).body.id as string;

const newTransaction = async (quantity = 1) =>
  (await http.post('/api/transactions').send({ productId: PRODUCT_ID, customerId: await newCustomer(), quantity, shipping }).expect(201)).body;

describe('Products and customers controllers', () => {
  it('serves the catalogue, product and inventory', async () => {
    expect((await http.get('/api/products').expect(200)).body).toEqual([expect.objectContaining({ id: PRODUCT_ID, availableStock: 2 })]);
    await http.get(`/api/products/${PRODUCT_ID}`).expect(200);
    expect((await http.get(`/api/products/${PRODUCT_ID}/inventory`).expect(200)).body).toEqual({ productId: PRODUCT_ID, availableStock: 2 });
    expect((await http.get(`/api/products/${MISSING_ID}`).expect(404)).body.error).toBe('PRODUCT_NOT_FOUND');
    await http.get('/api/products/not-a-uuid').expect(400);
  });

  it('creates customers and returns only their public profile', async () => {
    const id = await newCustomer();
    expect((await http.get(`/api/customers/${id}`).expect(200)).body).toEqual({ id, fullName: 'Ana Gómez' });
    await http.get(`/api/customers/${MISSING_ID}`).expect(404);
    await http.post('/api/customers').send({ fullName: '<b>', email: 'x', phone: '1' }).expect(400);
  });
});

describe('Transactions controller', () => {
  it('creates a pending transaction with the server-side total', async () => {
    const tx = await newTransaction();
    expect(tx).toEqual(expect.objectContaining({ status: 'PENDING', totalAmountInCents: TOTAL }));
    expect(tx).not.toHaveProperty('customerEmail');
    await http.get(`/api/transactions/${tx.reference}`).expect(200);
    await http.get('/api/transactions/TX-MISSING').expect(404);
  });

  it('maps stock and idempotency errors', async () => {
    const customerId = await newCustomer();
    await http.post('/api/transactions').send({ productId: PRODUCT_ID, customerId, quantity: 3, shipping }).expect(409);
    await http.post('/api/transactions').set('Idempotency-Key', 'bad key').send({ productId: PRODUCT_ID, customerId, quantity: 1, shipping }).expect(400);
    const first = await http.post('/api/transactions').set('Idempotency-Key', 'unit-key-0001').send({ productId: PRODUCT_ID, customerId, quantity: 1, shipping });
    const again = await http.post('/api/transactions').set('Idempotency-Key', 'unit-key-0001').send({ productId: PRODUCT_ID, customerId, quantity: 1, shipping });
    expect(again.body.reference).toBe(first.body.reference);
  });
});

describe('Payments controller and webhook', () => {
  it('returns acceptance contracts or 503 when the provider is down', async () => {
    expect((await http.get('/api/payments/acceptance-tokens').expect(200)).body.acceptanceToken).toBe('acc');
    gateway.acceptance = err(Errors.paymentProviderUnavailable());
    await http.get('/api/payments/acceptance-tokens').expect(503);
  });

  it('pays, rejects a duplicate payment and reports the verified status', async () => {
    const tx = await newTransaction();
    gateway.createResponses.push(ok(providerTx('APPROVED', { reference: tx.reference, amountInCents: TOTAL })));
    const body = { reference: tx.reference, cardToken: 'tok_test_12345', installments: 1, acceptanceToken: 'a', personalDataAuthToken: 'b' };
    expect((await http.post('/api/payments').send(body).expect(201)).body.status).toBe('APPROVED');
    await http.post('/api/payments').send(body).expect(409);
    expect((await http.get(`/api/payments/${tx.reference}`).expect(200)).body.status).toBe('APPROVED');
    await http.post('/api/payments').send({ ...body, cardToken: '4242424242424242' }).expect(400);
  });

  it('verifies webhook signatures', async () => {
    const tx = await newTransaction();
    const timestamp = 1_766_000_000;
    const checksum = createHash('sha256').update(`prov-9APPROVED${TOTAL}${timestamp}${env.PAYMENT_EVENTS_SECRET}`).digest('hex');
    const event = (reference: string) => ({
      event: 'transaction.updated',
      data: { transaction: { id: 'prov-9', reference, status: 'APPROVED', amount_in_cents: TOTAL } },
      signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum },
      timestamp,
    });
    expect((await http.post('/api/webhooks/payments').send(event(tx.reference)).expect(200)).body).toEqual({ received: true, applied: true });
    const forged = { ...event(tx.reference), timestamp: timestamp + 1 };
    await http.post('/api/webhooks/payments').send(forged).expect(401);
    const unknown = await http.post('/api/webhooks/payments').send({ ...event('TX-OTHER'), signature: { ...event('x').signature } });
    expect(unknown.status).toBe(200);
  });
});

describe('Orders, deliveries and platform', () => {
  it('serves orders and deliveries', async () => {
    const order = { id: randomUUID(), transactionId: 't', customerId: 'c', productId: PRODUCT_ID, quantity: 1, status: 'PENDING' as const, deliveryId: null };
    const delivery = { ...shipping, id: randomUUID(), orderId: order.id, status: 'PENDING' as const, postalCode: undefined };
    jest.spyOn(transactions, 'findOrderById').mockResolvedValueOnce(order);
    jest.spyOn(transactions, 'findDeliveryById').mockResolvedValueOnce(delivery);
    expect((await http.get(`/api/orders/${order.id}`).expect(200)).body).toEqual(expect.objectContaining({ status: 'PENDING' }));
    expect((await http.get(`/api/deliveries/${delivery.id}`).expect(200)).body).toEqual(expect.objectContaining({ postalCode: null }));
    await http.get(`/api/orders/${MISSING_ID}`).expect(404);
    await http.get(`/api/deliveries/${MISSING_ID}`).expect(404);
  });

  it('reports health, serves Swagger and hides unexpected errors', async () => {
    expect((await http.get('/api/health').expect(200)).body).toEqual({ status: 'ok', database: 'up' });
    prisma.isHealthy.mockResolvedValueOnce(false);
    await http.get('/api/health').expect(503);
    await http.get('/api/docs').expect(200);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(products, 'findAllActive').mockRejectedValueOnce(new Error('connection refused at 10.0.0.1'));
    const res = await http.get('/api/products').expect(500);
    expect(res.body).toEqual({ statusCode: 500, error: 'INTERNAL_ERROR', message: 'Unexpected error' });
  });
});
