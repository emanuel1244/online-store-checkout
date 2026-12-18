import { Prisma, PrismaClient } from '@prisma/client';
import { join } from 'node:path';
import { isUniqueViolation } from '../../../src/adapters/outbound/persistence/prisma-mappers';
import { PrismaCustomerRepository } from '../../../src/adapters/outbound/persistence/prisma-customer.repository';
import { PrismaProductRepository } from '../../../src/adapters/outbound/persistence/prisma-product.repository';
import { PrismaTransactionRepository } from '../../../src/adapters/outbound/persistence/prisma-transaction.repository';
import { runMigrations } from '../../../src/infrastructure/database/migrator';
import { seed, seedProducts } from '../../../src/infrastructure/database/seed';

/** Persistence adapters against a mocked Prisma client (the real SQL is covered by the integration suite). */
const NOW = new Date('2026-12-17T12:00:00.000Z');

const fakeDb = () => {
  const db = {
    product: { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
    customer: { upsert: jest.fn(), findUnique: jest.fn() },
    inventory: { updateMany: jest.fn(), update: jest.fn() },
    transaction: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
    paymentEvent: { createMany: jest.fn() },
    order: { update: jest.fn(), findUnique: jest.fn() },
    delivery: { findUnique: jest.fn() },
    $transaction: jest.fn(),
    $executeRawUnsafe: jest.fn(),
    $queryRawUnsafe: jest.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  return db;
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'tx-1',
  reference: 'TX-1',
  customerId: 'c1',
  productId: 'p1',
  quantity: 1,
  amountInCents: 100,
  baseFeeInCents: 10,
  shippingCostInCents: 20,
  totalAmountInCents: 130,
  currency: 'COP',
  status: 'PENDING',
  statusMessage: null,
  providerTransactionId: null,
  paymentRequestedAt: null,
  expiresAt: NOW,
  createdAt: NOW,
  customer: { email: 'ana@example.com' },
  product: { name: 'Audífonos' },
  order: { id: 'o1', delivery: { id: 'd1' } },
  ...overrides,
});

const input = {
  reference: 'TX-1',
  idempotencyKey: 'key-1',
  customerId: 'c1',
  productId: 'p1',
  quantity: 1,
  amountInCents: 100,
  baseFeeInCents: 10,
  shippingCostInCents: 20,
  totalAmountInCents: 130,
  currency: 'COP',
  expiresAt: NOW,
  shipping: { recipientName: 'Ana', address: 'Calle 1', city: 'Cali', department: 'Valle del Cauca', phone: '3001234567' },
};

const uniqueError = (target: string) =>
  new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '6', meta: { target: [target] } });

describe('PrismaProductRepository and PrismaCustomerRepository', () => {
  it('maps products with and without an inventory row', async () => {
    const db = fakeDb();
    const base = { id: 'p1', name: 'A', description: 'd', priceInCents: 1, imageUrl: '/a.webp', active: true };
    db.product.findMany.mockResolvedValue([{ ...base, inventory: { availableStock: 4 } }]);
    db.product.findUnique.mockResolvedValueOnce({ ...base, inventory: null }).mockResolvedValueOnce(null);
    const repo = new PrismaProductRepository(db as unknown as PrismaClient);
    expect(await repo.findAllActive()).toEqual([expect.objectContaining({ availableStock: 4 })]);
    expect(await repo.findById('p1')).toEqual(expect.objectContaining({ availableStock: 0 }));
    expect(await repo.findById('x')).toBeNull();
  });

  it('upserts and finds customers', async () => {
    const db = fakeDb();
    db.customer.upsert.mockResolvedValue({ id: 'c1' });
    db.customer.findUnique.mockResolvedValue({ id: 'c1' });
    const repo = new PrismaCustomerRepository(db as unknown as PrismaClient);
    await repo.upsertByEmail({ fullName: 'Ana', email: 'a@b.co', phone: '3001234567' });
    expect(db.customer.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'a@b.co' } }));
    expect(await repo.findById('c1')).toEqual({ id: 'c1' });
  });
});

describe('PrismaTransactionRepository', () => {
  it('reserves stock and creates the transaction, order and delivery', async () => {
    const db = fakeDb();
    db.inventory.updateMany.mockResolvedValue({ count: 1 });
    db.transaction.create.mockResolvedValue(row());
    const result = await new PrismaTransactionRepository(db as unknown as PrismaClient).createWithReservation(input);
    expect(result).toEqual({ success: true, value: expect.objectContaining({ reference: 'TX-1', orderId: 'o1', deliveryId: 'd1' }) });
    expect(db.inventory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { productId: 'p1', availableStock: { gte: 1 } } }));
  });

  it('returns INSUFFICIENT_STOCK, IDEMPOTENCY_CONFLICT or rethrows unknown errors', async () => {
    const db = fakeDb();
    const repo = new PrismaTransactionRepository(db as unknown as PrismaClient);
    db.inventory.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await repo.createWithReservation(input)).toEqual({ success: false, error: expect.objectContaining({ code: 'INSUFFICIENT_STOCK' }) });
    db.inventory.updateMany.mockResolvedValue({ count: 1 });
    db.transaction.create.mockRejectedValueOnce(uniqueError('idempotency_key'));
    expect(await repo.createWithReservation(input)).toEqual({ success: false, error: expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }) });
    db.transaction.create.mockRejectedValueOnce(new Error('db down'));
    await expect(repo.createWithReservation(input)).rejects.toThrow('db down');
  });

  it('finds, claims and attaches provider ids', async () => {
    const db = fakeDb();
    const repo = new PrismaTransactionRepository(db as unknown as PrismaClient);
    db.transaction.findUnique.mockResolvedValueOnce(row({ order: null })).mockResolvedValueOnce(null).mockResolvedValueOnce(row());
    expect(await repo.findByReference('TX-1')).toEqual(expect.objectContaining({ orderId: null, deliveryId: null }));
    expect(await repo.findByReference('x')).toBeNull();
    expect(await repo.findByIdempotencyKey('key-1')).toEqual(expect.objectContaining({ reference: 'TX-1' }));
    db.transaction.findUnique.mockResolvedValueOnce(null);
    expect(await repo.findByIdempotencyKey('none')).toBeNull();
    db.transaction.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await repo.claimPaymentRequest('TX-1', NOW)).toBe(true);
    expect(await repo.claimPaymentRequest('TX-1', NOW)).toBe(false);
    await repo.attachProviderTransaction('TX-1', 'prov-1');
    expect(db.transaction.update).toHaveBeenCalledWith({ where: { reference: 'TX-1' }, data: { providerTransactionId: 'prov-1' } });
  });

  it('applies outcomes once: approval consumes, rejection releases, duplicates do nothing', async () => {
    const db = fakeDb();
    const repo = new PrismaTransactionRepository(db as unknown as PrismaClient);
    const outcome = { status: 'APPROVED' as const, statusMessage: null, providerTransactionId: 'prov-1', eventKey: 'e1', source: 'WEBHOOK' as const };
    db.transaction.findUnique.mockResolvedValue({ id: 'tx-1', productId: 'p1', quantity: 1 });
    db.transaction.findUniqueOrThrow.mockResolvedValue(row({ status: 'APPROVED' }));

    db.transaction.updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await repo.applyOutcome('TX-1', outcome)).toEqual({ applied: true, transaction: expect.objectContaining({ status: 'APPROVED' }) });
    expect(db.inventory.update).toHaveBeenLastCalledWith({ where: { productId: 'p1' }, data: { reservedStock: { decrement: 1 } } });
    expect(db.order.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'CONFIRMED' }) }));

    db.transaction.updateMany.mockResolvedValueOnce({ count: 1 });
    await repo.applyOutcome('TX-1', { ...outcome, status: 'DECLINED', providerTransactionId: null, eventKey: 'e2' });
    expect(db.inventory.update).toHaveBeenLastCalledWith({
      where: { productId: 'p1' },
      data: { reservedStock: { decrement: 1 }, availableStock: { increment: 1 } },
    });

    db.inventory.update.mockClear();
    db.transaction.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await repo.applyOutcome('TX-1', outcome))?.applied).toBe(false);
    expect(db.inventory.update).not.toHaveBeenCalled();

    db.transaction.findUnique.mockResolvedValueOnce(null);
    expect(await repo.applyOutcome('missing', outcome)).toBeNull();
  });

  it('runs the maintenance queries and order/delivery lookups', async () => {
    const db = fakeDb();
    const repo = new PrismaTransactionRepository(db as unknown as PrismaClient);
    db.transaction.findMany.mockResolvedValue([row()]);
    expect(await repo.findExpiredWithoutPayment(NOW, NOW, 10)).toHaveLength(1);
    expect(await repo.findPendingWithProvider(NOW, 10)).toHaveLength(1);
    db.order.findUnique
      .mockResolvedValueOnce({ id: 'o1', transactionId: 't', customerId: 'c', productId: 'p', quantity: 1, status: 'PENDING', delivery: null })
      .mockResolvedValueOnce(null);
    expect(await repo.findOrderById('o1')).toEqual(expect.objectContaining({ deliveryId: null }));
    expect(await repo.findOrderById('x')).toBeNull();
    db.delivery.findUnique.mockResolvedValueOnce({ id: 'd1', orderId: 'o1', recipientName: 'Ana', address: 'a', city: 'c', department: 'd', postalCode: null, phone: '1', status: 'ASSIGNED' }).mockResolvedValueOnce(null);
    expect(await repo.findDeliveryById('d1')).toEqual(expect.objectContaining({ status: 'ASSIGNED' }));
    expect(await repo.findDeliveryById('x')).toBeNull();
  });

  it('detects unique violations only for the given field', () => {
    expect(isUniqueViolation(uniqueError('idempotency_key'), 'idempotency')).toBe(true);
    expect(isUniqueViolation(uniqueError('reference'), 'idempotency')).toBe(false);
    expect(isUniqueViolation(new Error('x'), 'idempotency')).toBe(false);
  });
});

describe('Migrator and seed with a mocked client', () => {
  it('applies only pending migrations inside a transaction', async () => {
    const db = fakeDb();
    db.$queryRawUnsafe.mockResolvedValue([{ name: '20261217000000_init' }]);
    const applied = await runMigrations(db as unknown as PrismaClient, join(__dirname, '..', '..', '..', 'prisma', 'migrations'));
    expect(applied).toEqual(['20261217000100_integrity_constraints']);
    expect(db.$executeRawUnsafe).toHaveBeenLastCalledWith('INSERT INTO "_app_migrations" ("name") VALUES ($1)', '20261217000100_integrity_constraints');
  });

  it('upserts every catalogue product without touching live stock', async () => {
    const db = fakeDb();
    expect(await seed(db as unknown as PrismaClient)).toBe(seedProducts.length);
    expect(db.product.upsert).toHaveBeenCalledTimes(seedProducts.length);
    expect(db.product.upsert.mock.calls[0][0].update).not.toHaveProperty('inventory');
  });
});
