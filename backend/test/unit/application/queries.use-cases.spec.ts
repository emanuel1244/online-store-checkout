import { CreateCustomerUseCase } from '../../../src/application/use-cases/customer.use-cases';
import { CreateTransactionUseCase } from '../../../src/application/use-cases/create-transaction.use-case';
import { GetDeliveryUseCase, GetOrderUseCase } from '../../../src/application/use-cases/order.use-cases';
import {
  GetProductInventoryUseCase,
  GetProductUseCase,
  ListProductsUseCase,
} from '../../../src/application/use-cases/product.use-cases';
import { err, ok } from '../../../src/shared/result';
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

describe('Product use cases', () => {
  const products = new InMemoryProducts([buildProduct(), buildProduct({ id: 'off', active: false })]);

  it('lists only active products', async () => {
    expect((await new ListProductsUseCase(products).execute()).map((p) => p.id)).toEqual(['product-1']);
  });

  it('gets a product and its inventory', async () => {
    expect(await new GetProductUseCase(products).execute('product-1')).toEqual(ok(products.items[0]));
    expect(await new GetProductInventoryUseCase(products).execute('product-1')).toEqual(
      ok({ productId: 'product-1', availableStock: 3 }),
    );
  });

  it('returns PRODUCT_NOT_FOUND', async () => {
    const notFound = err(expect.objectContaining({ code: 'PRODUCT_NOT_FOUND' }));
    expect(await new GetProductUseCase(products).execute('x')).toEqual(notFound);
    expect(await new GetProductInventoryUseCase(products).execute('x')).toEqual(notFound);
  });
});

describe('CreateCustomerUseCase', () => {
  it('normalizes input and upserts by email', async () => {
    const customers = new InMemoryCustomers([]);
    const useCase = new CreateCustomerUseCase(customers);
    const created = await useCase.execute({ fullName: ' Luis ', email: ' LUIS@Example.com ', phone: ' 3001112233 ' });
    expect(created).toEqual({ id: 'customer-1', fullName: 'Luis', email: 'luis@example.com', phone: '3001112233' });
    const updated = await useCase.execute({ fullName: 'Luis P', email: 'luis@example.com', phone: '3001112233' });
    expect(updated.id).toBe(created.id);
    expect(customers.items).toHaveLength(1);
  });
});

describe('Order and delivery queries', () => {
  it('finds the order and delivery created with a transaction', async () => {
    const products = new InMemoryProducts();
    const customers = new InMemoryCustomers();
    const transactions = new InMemoryTransactions(products, customers);
    const created = await new CreateTransactionUseCase(
      products,
      customers,
      transactions,
      new SequentialReferences(),
      new FakeClock(),
      settings,
    ).execute({ productId: 'product-1', customerId: 'customer-1', quantity: 1, shipping, idempotencyKey: null });
    if (!created.success) throw new Error('setup failed');

    const order = await new GetOrderUseCase(transactions).execute(created.value.orderId!);
    const delivery = await new GetDeliveryUseCase(transactions).execute(created.value.deliveryId!);
    expect(order).toEqual(ok(expect.objectContaining({ status: 'PENDING', quantity: 1 })));
    expect(delivery).toEqual(ok(expect.objectContaining({ city: 'Medellín', status: 'PENDING' })));

    expect(await new GetOrderUseCase(transactions).execute('x')).toEqual(
      err(expect.objectContaining({ code: 'ORDER_NOT_FOUND' })),
    );
    expect(await new GetDeliveryUseCase(transactions).execute('x')).toEqual(
      err(expect.objectContaining({ code: 'DELIVERY_NOT_FOUND' })),
    );
  });
});
