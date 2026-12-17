import { PaymentOutcomeService } from '../../../src/application/services/payment-outcome.service';
import { CreateTransactionUseCase } from '../../../src/application/use-cases/create-transaction.use-case';
import { ProcessPaymentUseCase } from '../../../src/application/use-cases/process-payment.use-case';
import { Errors } from '../../../src/domain/errors/domain-error';
import { err, ok } from '../../../src/shared/result';
import {
  FakeClock,
  FakeGateway,
  InMemoryCustomers,
  InMemoryProducts,
  InMemoryTransactions,
  SequentialReferences,
  providerTx,
  settings,
  shipping,
} from '../fakes';

const payment = {
  reference: 'REF-1',
  cardToken: 'tok_test_123',
  installments: 1,
  acceptanceToken: 'acc',
  personalDataAuthToken: 'pda',
};

const setup = async () => {
  const products = new InMemoryProducts();
  const customers = new InMemoryCustomers();
  const transactions = new InMemoryTransactions(products, customers);
  const clock = new FakeClock();
  const gateway = new FakeGateway();
  await new CreateTransactionUseCase(
    products,
    customers,
    transactions,
    new SequentialReferences(),
    clock,
    settings,
  ).execute({ productId: 'product-1', customerId: 'customer-1', quantity: 1, shipping, idempotencyKey: null });
  const useCase = new ProcessPaymentUseCase(
    transactions,
    gateway,
    new PaymentOutcomeService(transactions),
    clock,
    settings,
  );
  return { products, transactions, gateway, clock, useCase };
};

describe('ProcessPaymentUseCase', () => {
  it('charges the server-computed total and confirms an approved payment', async () => {
    const { useCase, gateway, products, transactions } = await setup();
    gateway.createResponses.push(ok(providerTx('APPROVED')));

    const result = await useCase.execute(payment);

    expect(result).toEqual(ok(expect.objectContaining({ status: 'APPROVED', providerTransactionId: 'prov-1' })));
    expect(gateway.requests[0]).toMatchObject({
      reference: 'REF-1',
      amountInCents: 26_500_000,
      currency: 'COP',
      customerEmail: 'ana@example.com',
      cardToken: 'tok_test_123',
    });
    expect(products.items[0].availableStock).toBe(2);
    expect(transactions.reserved.get('product-1')).toBe(0);
    expect(transactions.stored[0].order.status).toBe('CONFIRMED');
    expect(transactions.stored[0].delivery.status).toBe('ASSIGNED');
  });

  it('polls a pending provider transaction until it is final', async () => {
    const { useCase, gateway, clock, products } = await setup();
    gateway.createResponses.push(ok(providerTx('PENDING')));
    gateway.getResponses.push(err(Errors.paymentProviderUnavailable()), ok(providerTx('DECLINED')));

    const result = await useCase.execute(payment);

    expect(result).toEqual(ok(expect.objectContaining({ status: 'DECLINED' })));
    expect(clock.sleeps).toBe(2);
    expect(products.items[0].availableStock).toBe(3);
  });

  it('keeps the transaction pending when polling never reaches a final status', async () => {
    const { useCase, gateway, products } = await setup();
    gateway.createResponses.push(ok(providerTx('PENDING')));
    gateway.getResponses.push(ok(providerTx('PENDING')), ok(providerTx('PENDING')), ok(providerTx('PENDING')));

    const result = await useCase.execute(payment);

    expect(result).toEqual(ok(expect.objectContaining({ status: 'PENDING', providerTransactionId: 'prov-1' })));
    expect(gateway.getCalls).toBe(settings.paymentPollAttempts);
    expect(products.items[0].availableStock).toBe(2);
  });

  it('marks ERROR and releases stock when the provider refuses the request', async () => {
    const { useCase, gateway, products, transactions } = await setup();
    gateway.createResponses.push(err(Errors.paymentRejectedByProvider('Invalid card token')));

    const result = await useCase.execute(payment);

    expect(result).toEqual(ok(expect.objectContaining({ status: 'ERROR', statusMessage: 'Invalid card token' })));
    expect(products.items[0].availableStock).toBe(3);
    expect(transactions.stored[0].order.status).toBe('CANCELLED');
  });

  it('keeps the reservation when the provider is unreachable (outcome unknown)', async () => {
    const { useCase, products } = await setup();
    const result = await useCase.execute(payment);
    expect(result).toEqual(ok(expect.objectContaining({ status: 'PENDING' })));
    expect(products.items[0].availableStock).toBe(2);
  });

  it('rejects a second payment for the same transaction', async () => {
    const { useCase, gateway } = await setup();
    gateway.createResponses.push(ok(providerTx('APPROVED')));
    await useCase.execute(payment);
    const second = await useCase.execute(payment);
    expect(second).toEqual(err(expect.objectContaining({ code: 'TRANSACTION_NOT_PAYABLE' })));
    expect(gateway.requests).toHaveLength(1);
  });

  it('charges only once when two requests race', async () => {
    const { useCase, gateway } = await setup();
    gateway.createResponses.push(ok(providerTx('APPROVED')));
    const results = await Promise.all([useCase.execute(payment), useCase.execute(payment)]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(gateway.requests).toHaveLength(1);
  });

  it('fails for unknown references', async () => {
    const { useCase } = await setup();
    expect(await useCase.execute({ ...payment, reference: 'missing' })).toEqual(
      err(expect.objectContaining({ code: 'TRANSACTION_NOT_FOUND' })),
    );
  });

  it('does not approve when the provider amount differs from the charged total', async () => {
    const { useCase, gateway, transactions } = await setup();
    gateway.createResponses.push(ok(providerTx('APPROVED', { amountInCents: 1 })));
    const result = await useCase.execute(payment);
    expect(result).toEqual(err(expect.objectContaining({ code: 'EVENT_MISMATCH' })));
    expect(transactions.stored[0].transaction.status).toBe('PENDING');
  });

  it('reports not found if the transaction disappears while marking a rejection', async () => {
    const { useCase, gateway, transactions } = await setup();
    gateway.createResponses.push(err(Errors.paymentRejectedByProvider('bad')));
    jest.spyOn(transactions, 'applyOutcome').mockResolvedValueOnce(null);
    expect(await useCase.execute(payment)).toEqual(
      err(expect.objectContaining({ code: 'TRANSACTION_NOT_FOUND' })),
    );
  });
});
