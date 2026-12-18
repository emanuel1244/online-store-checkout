import { PrismaClient } from '@prisma/client';
import { PrismaCustomerRepository } from '../../src/adapters/outbound/persistence/prisma-customer.repository';
import { PrismaProductRepository } from '../../src/adapters/outbound/persistence/prisma-product.repository';
import { PrismaTransactionRepository } from '../../src/adapters/outbound/persistence/prisma-transaction.repository';
import { calculatePrice } from '../../src/domain/entities/transaction';
import { NewPendingTransaction, PaymentOutcome } from '../../src/domain/ports/transaction-repository.port';
import { seed } from '../../prisma/seed';
import { seedProducts } from '../../prisma/seed-data';
import { createTestClient, resetDatabase } from './database';

const [headphones, , keyboard] = seedProducts;
const FUTURE = new Date(Date.now() + 15 * 60_000);
const PAST = new Date(Date.now() - 60_000);

let prisma: PrismaClient;
let products: PrismaProductRepository;
let customers: PrismaCustomerRepository;
let transactions: PrismaTransactionRepository;
let customerId: string;
let counter = 0;

const pending = (overrides: Partial<NewPendingTransaction> = {}): NewPendingTransaction => {
  counter++;
  return {
    ...calculatePrice(headphones.priceInCents, 1, 500_000, 1_000_000),
    reference: `IT-${Date.now()}-${counter}`,
    idempotencyKey: null,
    customerId,
    productId: headphones.id,
    quantity: 1,
    currency: 'COP',
    expiresAt: FUTURE,
    shipping: {
      recipientName: 'Ana Gómez',
      address: 'Calle 1 # 2-3',
      city: 'Medellín',
      department: 'Antioquia',
      postalCode: '050001',
      phone: '3001234567',
    },
    ...overrides,
  };
};

const outcome = (status: PaymentOutcome['status'], eventKey: string): PaymentOutcome => ({
  status,
  statusMessage: null,
  providerTransactionId: null,
  eventKey,
  source: 'WEBHOOK',
});

const stockOf = (productId: string) =>
  prisma.inventory.findUniqueOrThrow({ where: { productId } });

const create = async (overrides: Partial<NewPendingTransaction> = {}) => {
  const result = await transactions.createWithReservation(pending(overrides));
  if (!result.success) throw new Error(result.error.code);
  return result.value;
};

beforeAll(() => {
  prisma = createTestClient();
  products = new PrismaProductRepository(prisma);
  customers = new PrismaCustomerRepository(prisma);
  transactions = new PrismaTransactionRepository(prisma);
});

beforeEach(async () => {
  await resetDatabase(prisma);
  customerId = (await customers.upsertByEmail({ fullName: 'Ana', email: 'ana@example.com', phone: '3001234567' })).id;
});

afterAll(() => prisma.$disconnect());

describe('Seed', () => {
  it('loads the catalogue and never overwrites live stock when re-run', async () => {
    await prisma.inventory.update({ where: { productId: headphones.id }, data: { availableStock: 1 } });
    await seed(prisma);
    expect(await prisma.product.count()).toBe(seedProducts.length);
    expect((await stockOf(headphones.id)).availableStock).toBe(1);
  });
});

describe('PrismaProductRepository', () => {
  it('lists active products with their available stock', async () => {
    await prisma.product.update({ where: { id: keyboard.id }, data: { active: false } });
    const list = await products.findAllActive();
    expect(list.map((p) => p.id)).not.toContain(keyboard.id);
    expect(list.find((p) => p.id === headphones.id)).toMatchObject({ availableStock: headphones.stock });
  });

  it('finds by id or returns null', async () => {
    expect(await products.findById(keyboard.id)).toMatchObject({ name: keyboard.name, availableStock: 3 });
    expect(await products.findById('00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('reports zero stock for a product without an inventory row', async () => {
    const created = await prisma.product.create({
      data: { name: 'No stock', description: 'x', priceInCents: 100, imageUrl: '/x.webp' },
    });
    expect((await products.findById(created.id))?.availableStock).toBe(0);
  });
});

describe('PrismaCustomerRepository', () => {
  it('upserts by email and finds by id', async () => {
    const updated = await customers.upsertByEmail({ fullName: 'Ana María', email: 'ana@example.com', phone: '3009999999' });
    expect(updated.id).toBe(customerId);
    expect(await customers.findById(customerId)).toMatchObject({ fullName: 'Ana María', phone: '3009999999' });
    expect(await customers.findById('00000000-0000-0000-0000-000000000000')).toBeNull();
  });
});

describe('PrismaTransactionRepository: reservation', () => {
  it('reserves stock and creates pending transaction, order and delivery atomically', async () => {
    const tx = await create();
    expect(tx).toMatchObject({ status: 'PENDING', customerEmail: 'ana@example.com', productName: headphones.name });
    expect(await stockOf(headphones.id)).toMatchObject({ availableStock: headphones.stock - 1, reservedStock: 1 });
    expect(await transactions.findOrderById(tx.orderId!)).toMatchObject({ status: 'PENDING', deliveryId: tx.deliveryId });
    expect(await transactions.findDeliveryById(tx.deliveryId!)).toMatchObject({ city: 'Medellín', status: 'PENDING' });
    expect(await transactions.findByReference(tx.reference)).toEqual(tx);
  });

  it('fails without side effects when stock is insufficient', async () => {
    const result = await transactions.createWithReservation(pending({ productId: keyboard.id, quantity: 4 }));
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: 'INSUFFICIENT_STOCK' }) });
    expect(await stockOf(keyboard.id)).toMatchObject({ availableStock: 3, reservedStock: 0 });
    expect(await prisma.transaction.count()).toBe(0);
  });

  it('sells exactly the available units under concurrent purchases', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => transactions.createWithReservation(pending({ productId: keyboard.id }))),
    );
    expect(results.filter((r) => r.success)).toHaveLength(3);
    expect(results.filter((r) => !r.success && r.error.code === 'INSUFFICIENT_STOCK')).toHaveLength(3);
    expect(await stockOf(keyboard.id)).toMatchObject({ availableStock: 0, reservedStock: 3 });
  });

  it('maps a duplicated idempotency key to IDEMPOTENCY_CONFLICT and rolls back the reservation', async () => {
    const first = await create({ idempotencyKey: 'key-1' });
    const second = await transactions.createWithReservation(pending({ idempotencyKey: 'key-1' }));
    expect(second).toEqual({ success: false, error: expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }) });
    expect(await transactions.findByIdempotencyKey('key-1')).toEqual(first);
    expect(await transactions.findByIdempotencyKey('missing')).toBeNull();
    expect((await stockOf(headphones.id)).availableStock).toBe(headphones.stock - 1);
  });

  it('rethrows unexpected database errors', async () => {
    await expect(
      transactions.createWithReservation(pending({ customerId: '00000000-0000-0000-0000-000000000000' })),
    ).rejects.toThrow();
  });
});

describe('PrismaTransactionRepository: payment claim', () => {
  it('lets exactly one concurrent request claim the payment', async () => {
    const tx = await create();
    const claims = await Promise.all(Array.from({ length: 5 }, () => transactions.claimPaymentRequest(tx.reference, new Date())));
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('refuses to claim an expired transaction', async () => {
    const tx = await create({ expiresAt: PAST });
    expect(await transactions.claimPaymentRequest(tx.reference, new Date())).toBe(false);
  });

  it('attaches the provider transaction id', async () => {
    const tx = await create();
    await transactions.attachProviderTransaction(tx.reference, 'prov-1');
    expect((await transactions.findByReference(tx.reference))?.providerTransactionId).toBe('prov-1');
  });
});

describe('PrismaTransactionRepository: outcomes', () => {
  it('approval consumes the reservation, confirms the order and assigns the delivery', async () => {
    const tx = await create();
    const result = await transactions.applyOutcome(tx.reference, { ...outcome('APPROVED', 'e1'), providerTransactionId: 'prov-9' });
    expect(result).toMatchObject({ applied: true, transaction: { status: 'APPROVED', providerTransactionId: 'prov-9' } });
    expect(await stockOf(headphones.id)).toMatchObject({ availableStock: headphones.stock - 1, reservedStock: 0 });
    expect(await transactions.findOrderById(tx.orderId!)).toMatchObject({ status: 'CONFIRMED' });
    expect(await transactions.findDeliveryById(tx.deliveryId!)).toMatchObject({ status: 'ASSIGNED' });
  });

  it('decline releases the stock and cancels order and delivery', async () => {
    const tx = await create();
    await transactions.applyOutcome(tx.reference, outcome('DECLINED', 'e1'));
    expect(await stockOf(headphones.id)).toMatchObject({ availableStock: headphones.stock, reservedStock: 0 });
    expect(await transactions.findOrderById(tx.orderId!)).toMatchObject({ status: 'CANCELLED' });
    expect(await transactions.findDeliveryById(tx.deliveryId!)).toMatchObject({ status: 'CANCELLED' });
  });

  it('is idempotent: repeated and late notifications change nothing', async () => {
    const tx = await create();
    await transactions.applyOutcome(tx.reference, outcome('APPROVED', 'e1'));
    const duplicate = await transactions.applyOutcome(tx.reference, outcome('APPROVED', 'e1'));
    const late = await transactions.applyOutcome(tx.reference, outcome('DECLINED', 'e2'));
    expect(duplicate?.applied).toBe(false);
    expect(late).toMatchObject({ applied: false, transaction: { status: 'APPROVED' } });
    expect(await stockOf(headphones.id)).toMatchObject({ availableStock: headphones.stock - 1, reservedStock: 0 });
    expect(await prisma.paymentEvent.count({ where: { transactionId: tx.id } })).toBe(2);
  });

  it('applies only one of two concurrent conflicting outcomes', async () => {
    const tx = await create();
    const results = await Promise.all([
      transactions.applyOutcome(tx.reference, outcome('APPROVED', 'a')),
      transactions.applyOutcome(tx.reference, outcome('DECLINED', 'b')),
    ]);
    expect(results.filter((r) => r?.applied)).toHaveLength(1);
    const stock = await stockOf(headphones.id);
    expect(stock.reservedStock).toBe(0);
    expect(stock.availableStock + (results.find((r) => r?.applied)?.transaction.status === 'APPROVED' ? 1 : 0)).toBe(
      headphones.stock,
    );
  });

  it('returns null for unknown references', async () => {
    expect(await transactions.applyOutcome('missing', outcome('APPROVED', 'x'))).toBeNull();
  });
});

describe('PrismaTransactionRepository: maintenance queries', () => {
  it('finds expired reservations that never reached the provider', async () => {
    const expired = await create({ expiresAt: PAST });
    const sent = await create({ expiresAt: PAST });
    await transactions.attachProviderTransaction(sent.reference, 'prov-2');
    await create();

    const found = await transactions.findExpiredWithoutPayment(new Date(), new Date(Date.now() - 3_600_000), 10);
    expect(found.map((t) => t.reference)).toEqual([expired.reference]);

    const withProvider = await transactions.findPendingWithProvider(new Date(), 10);
    expect(withProvider.map((t) => t.reference)).toEqual([sent.reference]);
  });

  it('returns null for unknown orders and deliveries', async () => {
    expect(await transactions.findOrderById('00000000-0000-0000-0000-000000000000')).toBeNull();
    expect(await transactions.findDeliveryById('00000000-0000-0000-0000-000000000000')).toBeNull();
  });
});

describe('Database constraints', () => {
  it('rejects negative stock even if application code tried to write it', async () => {
    await expect(
      prisma.inventory.update({ where: { productId: keyboard.id }, data: { availableStock: -1 } }),
    ).rejects.toThrow();
  });

  it('rejects a total that does not match its components', async () => {
    const tx = await create();
    await expect(
      prisma.transaction.update({
        where: { id: tx.id },
        data: { totalAmountInCents: tx.totalAmountInCents + 1 },
      }),
    ).rejects.toThrow();
  });
});
