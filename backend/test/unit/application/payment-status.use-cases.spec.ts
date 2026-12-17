import { PaymentOutcomeService } from '../../../src/application/services/payment-outcome.service';
import { CreateTransactionUseCase } from '../../../src/application/use-cases/create-transaction.use-case';
import { ExpireReservationsUseCase } from '../../../src/application/use-cases/expire-reservations.use-case';
import {
  GetAcceptanceTokensUseCase,
  GetPaymentStatusUseCase,
  GetTransactionUseCase,
  HandlePaymentEventUseCase,
} from '../../../src/application/use-cases/payment-status.use-cases';
import { Errors } from '../../../src/domain/errors/domain-error';
import { PaymentEventVerifier, VerifiedPaymentEvent } from '../../../src/domain/ports/payment-event-verifier.port';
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

const event = (overrides: Partial<VerifiedPaymentEvent> = {}): VerifiedPaymentEvent => ({
  eventKey: 'webhook:abc',
  providerTransactionId: 'prov-1',
  reference: 'REF-1',
  status: 'APPROVED',
  statusMessage: null,
  amountInCents: 26_500_000,
  ...overrides,
});

const setup = async () => {
  const products = new InMemoryProducts();
  const customers = new InMemoryCustomers();
  const transactions = new InMemoryTransactions(products, customers);
  const clock = new FakeClock();
  const gateway = new FakeGateway();
  const outcomes = new PaymentOutcomeService(transactions);
  await new CreateTransactionUseCase(
    products,
    customers,
    transactions,
    new SequentialReferences(),
    clock,
    settings,
  ).execute({ productId: 'product-1', customerId: 'customer-1', quantity: 1, shipping, idempotencyKey: null });
  const status = new GetPaymentStatusUseCase(transactions, gateway, outcomes);
  return { products, transactions, gateway, clock, outcomes, status };
};

describe('GetTransactionUseCase', () => {
  it('returns the transaction or TRANSACTION_NOT_FOUND', async () => {
    const { transactions } = await setup();
    const useCase = new GetTransactionUseCase(transactions);
    expect((await useCase.execute('REF-1')).success).toBe(true);
    expect(await useCase.execute('x')).toEqual(err(expect.objectContaining({ code: 'TRANSACTION_NOT_FOUND' })));
  });
});

describe('GetPaymentStatusUseCase', () => {
  it('returns local data when the transaction never reached the provider', async () => {
    const { status, gateway } = await setup();
    expect(await status.execute('REF-1')).toEqual(ok(expect.objectContaining({ status: 'PENDING' })));
    expect(gateway.getCalls).toBe(0);
  });

  it('reconciles a pending transaction with the provider', async () => {
    const { status, gateway, transactions } = await setup();
    await transactions.attachProviderTransaction('REF-1', 'prov-1');
    gateway.getResponses.push(ok(providerTx('APPROVED')));
    expect(await status.execute('REF-1')).toEqual(ok(expect.objectContaining({ status: 'APPROVED' })));
  });

  it('keeps pending when the provider cannot be reached', async () => {
    const { status, transactions } = await setup();
    await transactions.attachProviderTransaction('REF-1', 'prov-1');
    expect(await status.execute('REF-1')).toEqual(ok(expect.objectContaining({ status: 'PENDING' })));
  });

  it('surfaces provider data mismatches', async () => {
    const { status, gateway, transactions } = await setup();
    await transactions.attachProviderTransaction('REF-1', 'prov-1');
    gateway.getResponses.push(ok(providerTx('APPROVED', { reference: 'OTHER' })));
    expect(await status.execute('REF-1')).toEqual(err(expect.objectContaining({ code: 'EVENT_MISMATCH' })));
  });

  it('fails for unknown references', async () => {
    const { status } = await setup();
    expect((await status.execute('missing')).success).toBe(false);
  });
});

describe('HandlePaymentEventUseCase', () => {
  const verifier = (result: ReturnType<PaymentEventVerifier['verify']>): PaymentEventVerifier => ({
    verify: () => result,
  });

  it('applies a verified event once, even when it is delivered twice', async () => {
    const { transactions, outcomes, products } = await setup();
    const useCase = new HandlePaymentEventUseCase(verifier(ok(event())), transactions, outcomes);

    const first = await useCase.execute({ body: {}, checksumHeader: 'x' });
    const second = await useCase.execute({ body: {}, checksumHeader: 'x' });

    expect(first).toEqual(ok(expect.objectContaining({ applied: true })));
    expect(second).toEqual(ok(expect.objectContaining({ applied: false })));
    expect(products.items[0].availableStock).toBe(2);
    expect(transactions.reserved.get('product-1')).toBe(0);
  });

  it('ignores a late DECLINED after an APPROVED', async () => {
    const { transactions, outcomes, products } = await setup();
    await new HandlePaymentEventUseCase(verifier(ok(event())), transactions, outcomes).execute({ body: {}, checksumHeader: 'x' });
    const late = await new HandlePaymentEventUseCase(
      verifier(ok(event({ status: 'DECLINED', eventKey: 'webhook:def' }))),
      transactions,
      outcomes,
    ).execute({ body: {}, checksumHeader: 'x' });
    expect(late).toEqual(ok(expect.objectContaining({ applied: false })));
    expect(products.items[0].availableStock).toBe(2);
  });

  it('rejects invalid signatures, unknown references and tampered amounts', async () => {
    const { transactions, outcomes } = await setup();
    const run = (result: ReturnType<PaymentEventVerifier['verify']>) =>
      new HandlePaymentEventUseCase(verifier(result), transactions, outcomes).execute({ body: {}, checksumHeader: undefined });

    expect(await run(err(Errors.invalidEventSignature()))).toEqual(
      err(expect.objectContaining({ code: 'INVALID_EVENT_SIGNATURE' })),
    );
    expect(await run(ok(event({ reference: 'missing' })))).toEqual(
      err(expect.objectContaining({ code: 'TRANSACTION_NOT_FOUND' })),
    );
    expect(await run(ok(event({ amountInCents: 100 })))).toEqual(
      err(expect.objectContaining({ code: 'EVENT_MISMATCH' })),
    );
  });

  it('rejects a provider id different from the one attached', async () => {
    const { transactions, outcomes } = await setup();
    await transactions.attachProviderTransaction('REF-1', 'prov-1');
    const result = await new HandlePaymentEventUseCase(
      verifier(ok(event({ providerTransactionId: 'prov-other' }))),
      transactions,
      outcomes,
    ).execute({ body: {}, checksumHeader: 'x' });
    expect(result).toEqual(err(expect.objectContaining({ code: 'EVENT_MISMATCH' })));
  });

  it('does nothing for non-final event statuses', async () => {
    const { transactions, outcomes } = await setup();
    const result = await new HandlePaymentEventUseCase(
      verifier(ok(event({ status: 'PENDING' }))),
      transactions,
      outcomes,
    ).execute({ body: {}, checksumHeader: 'x' });
    expect(result).toEqual(ok(expect.objectContaining({ applied: false })));
  });

  it('reports not found if the transaction disappears while applying', async () => {
    const { transactions, outcomes } = await setup();
    jest.spyOn(transactions, 'applyOutcome').mockResolvedValueOnce(null);
    const result = await new HandlePaymentEventUseCase(verifier(ok(event())), transactions, outcomes).execute({
      body: {},
      checksumHeader: 'x',
    });
    expect(result).toEqual(err(expect.objectContaining({ code: 'TRANSACTION_NOT_FOUND' })));
  });
});

describe('GetAcceptanceTokensUseCase', () => {
  it('delegates to the gateway', async () => {
    const gateway = new FakeGateway();
    expect(await new GetAcceptanceTokensUseCase(gateway).execute()).toEqual(gateway.acceptance);
  });
});

describe('ExpireReservationsUseCase', () => {
  it('releases expired reservations and reconciles pending provider transactions', async () => {
    const { transactions, products, clock, status, gateway } = await setup();
    // Second transaction that reached the provider.
    await new CreateTransactionUseCase(
      products,
      new InMemoryCustomers(),
      transactions,
      { next: () => 'REF-2' },
      clock,
      settings,
    ).execute({ productId: 'product-1', customerId: 'customer-1', quantity: 1, shipping, idempotencyKey: null });
    await transactions.attachProviderTransaction('REF-2', 'prov-2');
    gateway.getResponses.push(ok(providerTx('APPROVED', { id: 'prov-2', reference: 'REF-2' })));

    clock.current = new Date(clock.current.getTime() + 20 * 60_000);
    const summary = await new ExpireReservationsUseCase(transactions, status, clock).execute();

    expect(summary).toEqual({ expired: 1, reconciled: 1 });
    expect(transactions.stored[0].transaction.status).toBe('EXPIRED');
    expect(transactions.stored[1].transaction.status).toBe('APPROVED');
    expect(products.items[0].availableStock).toBe(2);
  });

  it('counts nothing when there is nothing to do or outcomes are not applied', async () => {
    const { transactions, clock, status } = await setup();
    jest.spyOn(transactions, 'applyOutcome').mockResolvedValueOnce(null);
    clock.current = new Date(clock.current.getTime() + 20 * 60_000);
    expect(await new ExpireReservationsUseCase(transactions, status, clock).execute()).toEqual({
      expired: 0,
      reconciled: 0,
    });
  });
});
