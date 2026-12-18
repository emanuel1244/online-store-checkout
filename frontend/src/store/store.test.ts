import { acceptance, delivery, is, mockFetch, product, state, transaction } from '../../test/helpers';
import { createAppStore } from '.';
import { STORAGE_KEY, loadProgress } from './persistence';
import {
  clearTransaction,
  closeDetails,
  fetchAcceptance,
  fetchProducts,
  openDetails,
  payTransaction,
  refreshTransaction,
  resetCheckout,
  selectProduct,
  selectSelectedProduct,
  submitCheckout,
} from './slices';

const card = { brand: 'VISA' as const, lastFour: '4242' };

describe('productSlice', () => {
  it('loads products and selects one', async () => {
    mockFetch([{ match: is('GET', '/api/products'), body: [product] }]);
    const store = createAppStore(state({}));
    await store.dispatch(fetchProducts());
    store.dispatch(selectProduct('p1'));
    expect(store.getState().product.status).toBe('succeeded');
    expect(selectSelectedProduct(store.getState())).toEqual(product);
  });

  it('stores a friendly error on failure', async () => {
    mockFetch([{ match: is('GET', '/api/products'), reject: true }]);
    const store = createAppStore(state({}));
    await store.dispatch(fetchProducts());
    expect(store.getState().product).toMatchObject({ status: 'failed', error: expect.stringContaining('conectar') });
  });
});

describe('checkoutSlice and customerSlice', () => {
  it('opens and closes the details step keeping one idempotency key', () => {
    const store = createAppStore(state({}));
    store.dispatch(openDetails({ quantity: 2 }));
    const key = store.getState().checkout.idempotencyKey;
    store.dispatch(closeDetails());
    store.dispatch(openDetails({ quantity: 1 }));
    expect(store.getState().checkout).toMatchObject({ step: 'details', quantity: 1, idempotencyKey: key });
    expect(key).toBeTruthy();
    store.dispatch(resetCheckout());
    expect(store.getState().checkout.idempotencyKey).toBeNull();
  });

  it('loads acceptance tokens or keeps the error', async () => {
    mockFetch([
      { match: is('GET', 'acceptance-tokens'), body: acceptance, once: true },
      { match: is('GET', 'acceptance-tokens'), status: 503, body: { error: 'PAYMENT_PROVIDER_UNAVAILABLE' } },
    ]);
    const store = createAppStore(state({}));
    await store.dispatch(fetchAcceptance());
    expect(store.getState().checkout.acceptance).toEqual(acceptance);
    await store.dispatch(fetchAcceptance());
    expect(store.getState().checkout.error).toMatch('pasarela');
  });

  it('submits customer and transaction, then moves to the summary', async () => {
    const fetchMock = mockFetch([
      { match: is('POST', '/api/customers'), status: 201, body: { id: 'c1' } },
      { match: is('POST', '/api/transactions'), status: 201, body: transaction() },
    ]);
    const store = createAppStore(state({ product: { selectedId: 'p1' }, checkout: { idempotencyKey: 'key-12345678', quantity: 1 } }));
    await store.dispatch(submitCheckout({ delivery, card, cardToken: 'tok_test_1' }));

    const { checkout, customer, transaction: tx } = store.getState();
    expect(checkout).toMatchObject({ step: 'summary', card, cardToken: 'tok_test_1', status: 'succeeded' });
    expect(customer).toEqual({ delivery, customerId: 'c1' });
    expect(tx.current?.reference).toBe('TX-ABC-123');
    const [, init] = fetchMock.mock.calls[1];
    expect(init.headers['Idempotency-Key']).toBe('key-12345678');
    expect(JSON.parse(init.body)).toEqual({
      productId: 'p1',
      customerId: 'c1',
      quantity: 1,
      shipping: { recipientName: 'Ana Gómez', address: 'Calle 10 # 43-12', city: 'Medellín', department: 'Antioquia', phone: '3001234567' },
    });
  });

  it('keeps the error and rotates the key on idempotency conflicts', async () => {
    mockFetch([
      { match: is('POST', '/api/customers'), status: 201, body: { id: 'c1' } },
      { match: is('POST', '/api/transactions'), status: 409, body: { error: 'IDEMPOTENCY_CONFLICT', message: 'used' } },
    ]);
    const store = createAppStore(state({ product: { selectedId: 'p1' }, checkout: { idempotencyKey: 'key-12345678' } }));
    await store.dispatch(submitCheckout({ delivery: { ...delivery, postalCode: '050021' }, card, cardToken: 't' }));
    expect(store.getState().checkout).toMatchObject({ status: 'failed', error: 'used' });
    expect(store.getState().checkout.idempotencyKey).not.toBe('key-12345678');
  });

  it('shows stock errors in Spanish', async () => {
    mockFetch([
      { match: is('POST', '/api/customers'), status: 201, body: { id: 'c1' } },
      { match: is('POST', '/api/transactions'), status: 409, body: { error: 'INSUFFICIENT_STOCK' } },
    ]);
    const store = createAppStore(state({ product: { selectedId: 'p1' }, checkout: { idempotencyKey: 'k' } }));
    await store.dispatch(submitCheckout({ delivery, card, cardToken: 't' }));
    expect(store.getState().checkout.error).toMatch('unidades suficientes');
  });
});

describe('transactionSlice', () => {
  const ready = () =>
    createAppStore(
      state({ checkout: { step: 'summary', cardToken: 'tok_test_1', acceptance, card }, transaction: { current: transaction() } }),
    );

  it('pays with the token and acceptance, then shows the verified result', async () => {
    const fetchMock = mockFetch([{ match: is('POST', '/api/payments'), status: 201, body: transaction({ status: 'APPROVED' }) }]);
    const store = ready();
    await store.dispatch(payTransaction());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      reference: 'TX-ABC-123',
      cardToken: 'tok_test_1',
      installments: 1,
      acceptanceToken: 'acc',
      personalDataAuthToken: 'pda',
    });
    expect(store.getState().transaction).toMatchObject({ status: 'succeeded', current: { status: 'APPROVED' } });
    expect(store.getState().checkout).toMatchObject({ step: 'result', cardToken: null });
  });

  it('discards the single-use token when payment fails', async () => {
    mockFetch([{ match: is('POST', '/api/payments'), status: 503, body: { error: 'PAYMENT_PROVIDER_UNAVAILABLE' } }]);
    const store = ready();
    await store.dispatch(payTransaction());
    expect(store.getState().transaction.error?.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
    expect(store.getState().checkout).toMatchObject({ cardToken: null, step: 'summary' });
  });

  it('goes to the result when the transaction was already paid', async () => {
    mockFetch([{ match: is('POST', '/api/payments'), status: 409, body: { error: 'TRANSACTION_NOT_PAYABLE' } }]);
    const store = ready();
    await store.dispatch(payTransaction());
    expect(store.getState().checkout.step).toBe('result');
  });

  it('refreshes the verified status and clears it', async () => {
    mockFetch([
      { match: is('GET', '/api/payments/TX-ABC-123'), body: transaction({ status: 'DECLINED' }), once: true },
      { match: is('GET', '/api/payments/TX-ABC-123'), status: 500, body: null },
    ]);
    const store = ready();
    await store.dispatch(refreshTransaction('TX-ABC-123'));
    expect(store.getState().transaction.current?.status).toBe('DECLINED');
    await store.dispatch(refreshTransaction('TX-ABC-123'));
    expect(store.getState().transaction.error).toMatchObject({ status: 500, code: 'HTTP_ERROR' });
    store.dispatch(clearTransaction());
    expect(store.getState().transaction.current).toBeNull();
  });

  it('maps rate limiting and unexpected errors', async () => {
    mockFetch([{ match: is('POST', '/api/payments'), status: 429, body: { message: ['slow down'] } }]);
    const store = ready();
    await store.dispatch(payTransaction());
    expect(store.getState().transaction.error?.message).toMatch('Demasiados intentos');
  });
});

describe('progress persistence', () => {
  it('saves only safe fields and restores them after a reload', async () => {
    mockFetch([
      { match: is('POST', '/api/customers'), status: 201, body: { id: 'c1' } },
      { match: is('POST', '/api/transactions'), status: 201, body: transaction() },
    ]);
    const store = createAppStore(state({ product: { selectedId: 'p1' }, checkout: { idempotencyKey: 'k' } }));
    await store.dispatch(submitCheckout({ delivery, card, cardToken: 'tok_secret' }));

    const raw = window.sessionStorage.getItem(STORAGE_KEY) as string;
    expect(raw).not.toContain('tok_secret');
    expect(raw).toContain('TX-ABC-123');

    const restored = createAppStore(undefined, window.sessionStorage).getState();
    expect(restored.checkout).toMatchObject({ step: 'summary', card, cardToken: null });
    expect(restored.customer.delivery).toEqual(delivery);
    expect(restored.transaction.current?.reference).toBe('TX-ABC-123');
  });

  it('ignores missing or corrupt data and survives storage errors', () => {
    expect(loadProgress(window.sessionStorage)).toBeUndefined();
    window.sessionStorage.setItem(STORAGE_KEY, '{bad json');
    expect(loadProgress(window.sessionStorage)).toBeUndefined();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();

    const failing = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: jest.fn() } as unknown as Storage;
    const store = createAppStore(state({}), failing);
    expect(() => store.dispatch(openDetails({ quantity: 3 }))).not.toThrow();
  });
});
