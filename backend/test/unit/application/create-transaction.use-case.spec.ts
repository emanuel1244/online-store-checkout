import { CreateTransactionUseCase } from '../../../src/application/use-cases/create-transaction.use-case';
import {
  FakeClock,
  InMemoryCustomers,
  InMemoryProducts,
  InMemoryTransactions,
  SequentialReferences,
  buildProduct,
  settings,
  shipping,
} from '../fakes';

const setup = (stock = 3) => {
  const products = new InMemoryProducts([buildProduct({ availableStock: stock })]);
  const customers = new InMemoryCustomers();
  const transactions = new InMemoryTransactions(products, customers);
  const useCase = new CreateTransactionUseCase(
    products,
    customers,
    transactions,
    new SequentialReferences(),
    new FakeClock(),
    settings,
  );
  return { products, transactions, useCase };
};

const command = {
  productId: 'product-1',
  customerId: 'customer-1',
  quantity: 1,
  shipping,
  idempotencyKey: null,
};

describe('CreateTransactionUseCase', () => {
  it('creates a PENDING transaction with server-side pricing and reserves stock', async () => {
    const { useCase, products, transactions } = setup();
    const result = await useCase.execute(command);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value).toMatchObject({
      reference: 'REF-1',
      status: 'PENDING',
      amountInCents: 25_000_000,
      baseFeeInCents: 500_000,
      shippingCostInCents: 1_000_000,
      totalAmountInCents: 26_500_000,
      expiresAt: new Date('2026-12-17T12:15:00.000Z'),
    });
    expect(products.items[0].availableStock).toBe(2);
    expect(transactions.reserved.get('product-1')).toBe(1);
  });

  it.each([
    ['invalid quantity', { quantity: 0 }, 'VALIDATION_ERROR'],
    ['unknown product', { productId: 'nope' }, 'PRODUCT_NOT_FOUND'],
    ['unknown customer', { customerId: 'nope' }, 'CUSTOMER_NOT_FOUND'],
    ['not enough stock', { quantity: 4 }, 'INSUFFICIENT_STOCK'],
  ])('fails on %s without reserving stock', async (_, overrides, code) => {
    const { useCase, products } = setup();
    const result = await useCase.execute({ ...command, ...overrides });
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code }) });
    expect(products.items[0].availableStock).toBe(3);
  });

  it('fails for inactive products', async () => {
    const { useCase, products } = setup();
    products.items[0] = { ...products.items[0], active: false };
    const result = await useCase.execute(command);
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: 'PRODUCT_INACTIVE' }) });
  });

  it('returns the original transaction when the idempotency key is replayed', async () => {
    const { useCase, products } = setup();
    const first = await useCase.execute({ ...command, idempotencyKey: 'key-1' });
    const second = await useCase.execute({ ...command, idempotencyKey: 'key-1' });
    expect(second).toEqual(first);
    expect(products.items[0].availableStock).toBe(2);
  });

  it('rejects a reused idempotency key with a different request', async () => {
    const { useCase } = setup();
    await useCase.execute({ ...command, idempotencyKey: 'key-1' });
    const result = await useCase.execute({ ...command, quantity: 2, idempotencyKey: 'key-1' });
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }) });
  });

  it('returns the winner when a concurrent request with the same key was stored first', async () => {
    const { useCase, transactions } = setup();
    const winner = await useCase.execute({ ...command, idempotencyKey: 'key-1' });
    // Simulate: replay lookup missed (race) and the insert hit the unique constraint.
    const lookup = jest
      .spyOn(transactions, 'findByIdempotencyKey')
      .mockResolvedValueOnce(null);
    transactions.failNextCreateWithConflict = true;
    const result = await useCase.execute({ ...command, idempotencyKey: 'key-1' });
    expect(result).toEqual(winner);
    lookup.mockRestore();
  });

  it('propagates the conflict when there is no idempotency key', async () => {
    const { useCase, transactions } = setup();
    transactions.failNextCreateWithConflict = true;
    const result = await useCase.execute(command);
    expect(result.success).toBe(false);
  });

  it('lets only one buyer take the last unit', async () => {
    const { useCase, products } = setup(1);
    const results = await Promise.all([
      useCase.execute({ ...command }),
      useCase.execute({ ...command }),
    ]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(results.filter((r) => !r.success)).toHaveLength(1);
    expect(products.items[0].availableStock).toBe(0);
  });
});
