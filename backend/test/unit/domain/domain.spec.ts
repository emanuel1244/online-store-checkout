import { ensureSellable, ensureStock } from '../../../src/domain/entities/product';
import { calculatePrice, ensurePayable } from '../../../src/domain/entities/transaction';
import { validateQuantity } from '../../../src/domain/value-objects/quantity';
import {
  consumesStock,
  fromProviderStatus,
  isFinalStatus,
} from '../../../src/domain/value-objects/transaction-status';
import { Railway, andThen, err, map, ok } from '../../../src/shared/result';
import { InMemoryCustomers, InMemoryProducts, InMemoryTransactions, NOW, buildProduct, settings, shipping } from '../fakes';

describe('Result / Railway', () => {
  it('map and andThen only run on the success track', () => {
    expect(map(ok(2), (v) => v * 2)).toEqual(ok(4));
    expect(map(err('boom'), (v: number) => v * 2)).toEqual(err('boom'));
    expect(andThen(ok(2), (v) => ok(v + 1))).toEqual(ok(3));
    expect(andThen(err('boom'), () => ok(1))).toEqual(err('boom'));
  });

  it('stops the pipeline at the first failure', async () => {
    const skipped = jest.fn();
    const result = await Railway.of(1)
      .andThen((v) => ok(v + 1))
      .andThen(() => err('stop'))
      .map(skipped)
      .tap(skipped)
      .run();
    expect(result).toEqual(err('stop'));
    expect(skipped).not.toHaveBeenCalled();
  });

  it('map and tap keep the success track', async () => {
    const result = await Railway.from(Promise.resolve(ok(2)))
      .map(async (v) => v * 10)
      .tap(() => ok('ignored'))
      .run();
    expect(result).toEqual(ok(20));
  });

  it('tap moves to the failure track when the side effect fails', async () => {
    expect(await Railway.of(1).tap(() => err('side effect failed')).run()).toEqual(
      err('side effect failed'),
    );
  });
});

describe('TransactionStatus', () => {
  it('maps provider statuses and treats unknown values as pending', () => {
    expect(fromProviderStatus('approved')).toBe('APPROVED');
    expect(fromProviderStatus('DECLINED')).toBe('DECLINED');
    expect(fromProviderStatus('SOMETHING_NEW')).toBe('PENDING');
  });

  it('identifies final statuses and stock consumption', () => {
    expect(isFinalStatus('PENDING')).toBe(false);
    expect(isFinalStatus('ERROR')).toBe(true);
    expect(consumesStock('APPROVED')).toBe(true);
    expect(consumesStock('DECLINED')).toBe(false);
  });
});

describe('Quantity', () => {
  it.each([1, 5])('accepts %i', (q) => expect(validateQuantity(q).success).toBe(true));
  it.each([0, 6, 1.5, -1])('rejects %p', (q) => {
    const result = validateQuantity(q);
    expect(result.success).toBe(false);
  });
});

describe('Product rules', () => {
  it('rejects inactive products', () => {
    const result = ensureSellable(buildProduct({ active: false }));
    expect(result).toEqual(err(expect.objectContaining({ code: 'PRODUCT_INACTIVE' })));
    expect(ensureSellable(buildProduct()).success).toBe(true);
  });

  it('rejects quantities above the available stock', () => {
    expect(ensureStock(buildProduct({ availableStock: 1 }), 2)).toEqual(
      err(expect.objectContaining({ code: 'INSUFFICIENT_STOCK' })),
    );
    expect(ensureStock(buildProduct({ availableStock: 2 }), 2).success).toBe(true);
  });
});

describe('Transaction rules', () => {
  it('always adds base fee and shipping to the product amount', () => {
    expect(calculatePrice(10_000, 2, 500, 1_000)).toEqual({
      amountInCents: 20_000,
      baseFeeInCents: 500,
      shippingCostInCents: 1_000,
      totalAmountInCents: 21_500,
    });
  });

  const pending = async () => {
    const products = new InMemoryProducts();
    const repo = new InMemoryTransactions(products, new InMemoryCustomers());
    const created = await repo.createWithReservation({
      ...calculatePrice(1, 1, settings.baseFeeInCents, settings.shippingCostInCents),
      reference: 'R',
      idempotencyKey: null,
      customerId: 'customer-1',
      productId: 'product-1',
      quantity: 1,
      currency: 'COP',
      expiresAt: new Date(NOW.getTime() + 60_000),
      shipping,
    });
    if (!created.success) throw new Error('setup failed');
    return created.value;
  };

  it('is payable only when pending, unclaimed and not expired', async () => {
    const tx = await pending();
    expect(ensurePayable(tx, NOW).success).toBe(true);
    expect(ensurePayable({ ...tx, status: 'APPROVED' }, NOW)).toEqual(
      err(expect.objectContaining({ code: 'TRANSACTION_NOT_PAYABLE' })),
    );
    expect(ensurePayable({ ...tx, paymentRequestedAt: NOW }, NOW).success).toBe(false);
    expect(ensurePayable(tx, new Date(NOW.getTime() + 120_000)).success).toBe(false);
  });
});
