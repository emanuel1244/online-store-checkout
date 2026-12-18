import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { seedProducts } from '../../prisma/seed-data';
import { resetDatabase } from './database';
import { createHttpApp } from './http-env';

const [headphones, , keyboard] = seedProducts;
const shipping = {
  recipientName: 'Ana Gómez',
  address: 'Calle 10 # 43-12',
  city: 'Medellín',
  department: 'Antioquia',
  postalCode: '050021',
  phone: '3001234567',
};

let app: INestApplication;
let http: ReturnType<typeof request>;

const createCustomer = async (): Promise<string> =>
  (await http.post('/api/customers').send({ fullName: 'Ana Gómez', email: 'ana@example.com', phone: '3001234567' }).expect(201))
    .body.id;

beforeAll(async () => {
  app = await createHttpApp();
  http = request(app.getHttpServer());
});

beforeEach(() => resetDatabase(app.get(PrismaService)));

afterAll(() => app.close());

describe('Products', () => {
  it('GET /api/products lists the catalogue with stock', async () => {
    const res = await http.get('/api/products').expect(200);
    expect(res.body).toHaveLength(3);
    expect(res.body[0]).toEqual(
      expect.objectContaining({ id: headphones.id, priceInCents: headphones.priceInCents, availableStock: 10 }),
    );
  });

  it('GET /api/products/:id and /inventory', async () => {
    const product = await http.get(`/api/products/${keyboard.id}`).expect(200);
    expect(product.body).toEqual(expect.objectContaining({ name: keyboard.name, availableStock: 3 }));
    const inv = await http.get(`/api/products/${keyboard.id}/inventory`).expect(200);
    expect(inv.body).toEqual({ productId: keyboard.id, availableStock: 3 });
  });

  it('returns 404 for unknown and 400 for malformed ids', async () => {
    const res = await http.get('/api/products/6f1d2c3a-1b2c-4d5e-8f90-000000000000').expect(404);
    expect(res.body).toEqual(expect.objectContaining({ error: 'PRODUCT_NOT_FOUND' }));
    await http.get('/api/products/not-a-uuid/inventory').expect(400);
    await http.get('/api/products/6f1d2c3a-1b2c-4d5e-8f90-000000000000/inventory').expect(404);
  });
});

describe('Customers', () => {
  it('creates and upserts by email', async () => {
    const first = await createCustomer();
    const second = await createCustomer();
    expect(second).toBe(first);
  });

  it.each([
    [{ fullName: 'A', email: 'ana@example.com', phone: '3001234567' }],
    [{ fullName: 'Ana', email: 'not-an-email', phone: '3001234567' }],
    [{ fullName: 'Ana', email: 'ana@example.com', phone: '12' }],
    [{ fullName: '<script>', email: 'ana@example.com', phone: '3001234567' }],
    [{ fullName: 'Ana', email: 'ana@example.com', phone: '3001234567', admin: true }],
  ])('rejects invalid input %#', async (body) => {
    await http.post('/api/customers').send(body).expect(400);
  });
});

describe('Transactions', () => {
  it('creates a PENDING transaction with the server-side total and reserves stock', async () => {
    const customerId = await createCustomer();
    const res = await http
      .post('/api/transactions')
      .send({ productId: headphones.id, customerId, quantity: 2, shipping })
      .expect(201);
    expect(res.body).toEqual(
      expect.objectContaining({
        status: 'PENDING',
        quantity: 2,
        amountInCents: headphones.priceInCents * 2,
        baseFeeInCents: 500_000,
        shippingCostInCents: 1_000_000,
        totalAmountInCents: headphones.priceInCents * 2 + 1_500_000,
      }),
    );
    expect(res.body).not.toHaveProperty('customerEmail');
    expect(res.body).not.toHaveProperty('providerTransactionId');

    await http.get(`/api/transactions/${res.body.reference}`).expect(200);
    const order = await http.get(`/api/orders/${res.body.orderId}`).expect(200);
    expect(order.body).toEqual(expect.objectContaining({ status: 'PENDING', deliveryId: res.body.deliveryId }));
    const delivery = await http.get(`/api/deliveries/${res.body.deliveryId}`).expect(200);
    expect(delivery.body).toEqual(expect.objectContaining({ city: 'Medellín', status: 'PENDING' }));
    expect((await http.get(`/api/products/${headphones.id}/inventory`)).body.availableStock).toBe(8);
  });

  it('ignores client-sent prices: unknown fields are rejected', async () => {
    const customerId = await createCustomer();
    await http
      .post('/api/transactions')
      .send({ productId: headphones.id, customerId, quantity: 1, shipping, totalAmountInCents: 1 })
      .expect(400);
  });

  it('returns 409 when there is not enough stock', async () => {
    const customerId = await createCustomer();
    await http.post('/api/transactions').send({ productId: keyboard.id, customerId, quantity: 3, shipping }).expect(201);
    const res = await http
      .post('/api/transactions')
      .send({ productId: keyboard.id, customerId, quantity: 1, shipping })
      .expect(409);
    expect(res.body.error).toBe('INSUFFICIENT_STOCK');
  });

  it('replays the same Idempotency-Key without reserving twice', async () => {
    const customerId = await createCustomer();
    const body = { productId: headphones.id, customerId, quantity: 1, shipping };
    const first = await http.post('/api/transactions').set('Idempotency-Key', 'checkout-key-001').send(body).expect(201);
    const second = await http.post('/api/transactions').set('Idempotency-Key', 'checkout-key-001').send(body).expect(201);
    expect(second.body.reference).toBe(first.body.reference);
    expect((await http.get(`/api/products/${headphones.id}/inventory`)).body.availableStock).toBe(9);
    await http.post('/api/transactions').set('Idempotency-Key', 'bad key!').send(body).expect(400);
  });

  it('validates the payload and returns 404 for unknown resources', async () => {
    const customerId = await createCustomer();
    await http.post('/api/transactions').send({ productId: headphones.id, customerId, quantity: 9, shipping }).expect(400);
    await http
      .post('/api/transactions')
      .send({ productId: headphones.id, customerId, quantity: 1, shipping: { ...shipping, postalCode: 'abc' } })
      .expect(400);
    await http
      .post('/api/transactions')
      .send({ productId: headphones.id, customerId: '6f1d2c3a-1b2c-4d5e-8f90-000000000000', quantity: 1, shipping })
      .expect(404);
    await http.get('/api/transactions/UNKNOWN').expect(404);
    await http.get('/api/orders/6f1d2c3a-1b2c-4d5e-8f90-000000000000').expect(404);
    await http.get('/api/deliveries/6f1d2c3a-1b2c-4d5e-8f90-000000000000').expect(404);
  });
});

describe('Platform', () => {
  it('reports health, serves Swagger and sets security headers', async () => {
    const health = await http.get('/api/health').expect(200);
    expect(health.body).toEqual({ status: 'ok', database: 'up' });
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-powered-by']).toBeUndefined();
    await http.get('/api/docs').expect(200);
  });

  it('only allows configured CORS origins', async () => {
    const allowed = await http.get('/api/products').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const denied = await http.get('/api/products').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns 503 when the database is down', async () => {
    jest.spyOn(app.get(PrismaService), 'isHealthy').mockResolvedValueOnce(false);
    await http.get('/api/health').expect(503);
  });
});
