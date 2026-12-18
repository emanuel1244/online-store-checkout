import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { acceptance, delivery, is, mockFetch, product, renderApp, state, transaction } from '../../test/helpers';
import { MAX_POLLS, POLL_INTERVAL_MS } from './ResultPage';

const soldOut = { ...product, id: 'p2', name: 'Teclado', priceInCents: 21_990_000, availableStock: 0 };
const card = { brand: 'VISA' as const, lastFour: '4242' };

const fillCheckoutForm = async (user: ReturnType<typeof userEvent.setup>, number = '4242424242424242') => {
  await user.type(screen.getByLabelText('Número de tarjeta'), number);
  await user.type(screen.getByLabelText('Vencimiento'), '1229');
  await user.type(screen.getByLabelText('CVC'), '123');
  await user.type(screen.getByLabelText('Nombre del titular'), 'Ana Gomez');
  await user.type(screen.getByLabelText('Nombre de quien recibe'), 'Ana Gómez');
  await user.type(screen.getByLabelText('Correo electrónico'), 'ana@example.com');
  await user.type(screen.getByLabelText('Teléfono'), '3001234567');
  await user.type(screen.getByLabelText('Dirección'), 'Calle 10 # 43-12');
  await user.selectOptions(screen.getByLabelText('Departamento'), 'Antioquia');
  await user.type(screen.getByLabelText('Ciudad'), 'Medellín');
  await user.click(screen.getByRole('checkbox', { name: /términos y condiciones/ }));
  await user.click(screen.getByRole('checkbox', { name: /datos personales/ }));
};

describe('Screen 1: product page', () => {
  it('shows products from the API with stock and disables sold-out items', async () => {
    mockFetch([{ match: is('GET', '/api/products'), body: [product, soldOut] }]);
    renderApp(<App />);

    expect(await screen.findByRole('heading', { name: product.name })).toBeInTheDocument();
    expect(screen.getByText('10 unidades disponibles')).toBeInTheDocument();
    expect(screen.getByText('$ 289.900')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: product.name })).toHaveAttribute('loading', 'lazy');
    expect(screen.getByText('Agotado')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sin existencias' })).toBeDisabled();
  });

  it('shows singular and low stock labels', async () => {
    mockFetch([{ match: is('GET', '/api/products'), body: [{ ...product, availableStock: 1 }] }]);
    renderApp(<App />);
    expect(await screen.findByText('1 unidad disponible')).toBeInTheDocument();
  });

  it('shows an error with retry when the API is down', async () => {
    const fetchMock = mockFetch([
      { match: is('GET', '/api/products'), reject: true, once: true },
      { match: is('GET', '/api/products'), body: [product] },
    ]);
    renderApp(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos conectar');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: product.name })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('Screen 2: payment and delivery modal', () => {
  const openModal = async () => {
    const fetchMock = mockFetch([
      { match: is('GET', '/api/products'), body: [product] },
      { match: is('GET', 'acceptance-tokens'), body: acceptance },
      { match: is('POST', 'provider.test/v1/tokens/cards'), status: 201, body: { data: { id: 'tok_test_99' } } },
      { match: is('POST', '/api/customers'), status: 201, body: { id: 'c1' } },
      { match: is('POST', '/api/transactions'), status: 201, body: transaction() },
    ]);
    const user = userEvent.setup();
    const utils = renderApp(<App />);
    await user.click(await screen.findByRole('button', { name: 'Pagar con tarjeta de crédito' }));
    await screen.findByRole('dialog', { name: 'Datos de pago y entrega' });
    return { ...utils, user, fetchMock };
  };

  it('validates every field before calling the payment provider', async () => {
    const { user, fetchMock } = await openModal();
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen' }));

    expect(screen.getByText('Ingresa el número de la tarjeta.')).toBeInTheDocument();
    expect(screen.getByText('Ingresa tu correo electrónico.')).toBeInTheDocument();
    expect(screen.getByText(/Debes aceptar los términos/)).toBeInTheDocument();
    expect(screen.getByLabelText('Número de tarjeta')).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('tokens/cards'))).toBe(false);
  });

  it('formats the card, detects the brand and shows the right logo', async () => {
    const { user } = await openModal();
    const number = screen.getByLabelText('Número de tarjeta');
    await user.type(number, '5555555555554444');
    expect(number).toHaveValue('5555 5555 5555 4444');
    expect(screen.getByRole('img', { name: 'Mastercard' })).toBeInTheDocument();
    await user.clear(number);
    await user.type(number, '4242');
    expect(screen.getByRole('img', { name: 'Visa' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Vencimiento'), '1229');
    expect(screen.getByLabelText('Vencimiento')).toHaveValue('12/29');
  });

  it('tokenizes in the browser, never stores the card and goes to the summary', async () => {
    const { user, fetchMock, store } = await openModal();
    await fillCheckoutForm(user);
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen' }));

    expect(await screen.findByRole('heading', { name: 'Resumen de tu compra' })).toBeInTheDocument();
    const tokenCall = fetchMock.mock.calls.find(([url]) => String(url).includes('tokens/cards'));
    expect(tokenCall?.[1].headers.Authorization).toBe('Bearer pub_test_frontend');
    expect(JSON.parse(tokenCall?.[1].body)).toMatchObject({ number: '4242424242424242', exp_month: '12', exp_year: '29' });

    const backendBodies = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api')).map(([, init]) => String(init?.body ?? ''));
    expect(backendBodies.join()).not.toContain('4242424242424242');
    const persisted = JSON.stringify(store.getState()) + window.sessionStorage.getItem('checkout-progress-v1');
    expect(persisted).not.toContain('4242424242424242');
    expect(persisted).not.toContain('"123"');
    expect(store.getState().checkout.card).toEqual(card);
  });

  it('shows the provider error when tokenization fails', async () => {
    const { user, fetchMock } = await openModal();
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('tokens/cards') ? ({ ok: false, status: 422, json: async () => ({}) } as Response) : ({ ok: true, status: 200, json: async () => acceptance } as Response),
    );
    await fillCheckoutForm(user);
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no aceptó los datos de la tarjeta');
  });

  it('shows a network error when the provider cannot be reached', async () => {
    const { user, fetchMock } = await openModal();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('tokens/cards')) throw new TypeError('offline');
      return { ok: true, status: 200, json: async () => acceptance } as Response;
    });
    await fillCheckoutForm(user);
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Revisa tu conexión');
  });

  it('closes with Escape, the close button and a click outside, keeping focus inside while open', async () => {
    const { user } = await openModal();
    const dialog = screen.getByRole('dialog');
    const focusables = within(dialog).getAllByRole('button');
    focusables[focusables.length - 1].focus();
    await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    within(dialog).getByRole('button', { name: 'Cerrar' }).focus();
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pagar con tarjeta de crédito' }));
    await user.click(await screen.findByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pagar con tarjeta de crédito' }));
    await user.click(document.querySelector('[role="dialog"]')?.parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('prefills delivery data after a reload and shows backend errors', async () => {
    mockFetch([
      { match: is('GET', '/api/products'), body: [product] },
      { match: is('GET', 'acceptance-tokens'), body: acceptance },
      { match: is('POST', 'tokens/cards'), status: 201, body: { data: { id: 'tok_test_1' } } },
      { match: is('POST', '/api/customers'), status: 201, body: { id: 'c1' } },
      { match: is('POST', '/api/transactions'), status: 409, body: { error: 'INSUFFICIENT_STOCK' } },
    ]);
    const user = userEvent.setup();
    renderApp(<App />, state({ product: { selectedId: 'p1' }, customer: { delivery }, checkout: { step: 'details', idempotencyKey: 'k' } }));
    expect(await screen.findByLabelText('Correo electrónico')).toHaveValue('ana@example.com');
    expect(screen.getByLabelText('Número de tarjeta')).toHaveValue('');

    await user.type(screen.getByLabelText('Número de tarjeta'), '4242424242424242');
    await user.type(screen.getByLabelText('Vencimiento'), '1229');
    await user.type(screen.getByLabelText('CVC'), '123');
    await user.type(screen.getByLabelText('Nombre del titular'), 'Ana Gomez');
    await user.click(screen.getByRole('checkbox', { name: /términos/ }));
    await user.click(screen.getByRole('checkbox', { name: /datos personales/ }));
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('unidades suficientes');
  });
});

describe('Screen 3: summary with backdrop', () => {
  const summaryState = (overrides = {}) =>
    state({ checkout: { step: 'summary', cardToken: 'tok_test_1', acceptance, card, ...overrides }, transaction: { current: transaction() } });

  it('shows the server breakdown and pays from the backdrop', async () => {
    mockFetch([
      { match: is('POST', '/api/payments'), status: 201, body: transaction({ status: 'APPROVED' }) },
      { match: is('GET', '/api/payments/TX-ABC-123'), body: transaction({ status: 'APPROVED' }) },
    ]);
    renderApp(<App />, summaryState(), '/checkout/summary');

    const sheet = screen.getByRole('region', { name: 'Resumen de la compra' });
    expect(within(sheet).getByText('$ 289.900')).toBeInTheDocument();
    expect(within(sheet).getByText('$ 5.000')).toBeInTheDocument();
    expect(within(sheet).getByText('$ 10.000')).toBeInTheDocument();
    expect(within(sheet).getByText('$ 304.900')).toBeInTheDocument();
    expect(within(sheet).getByText('Visa terminada en 4242')).toBeInTheDocument();

    await userEvent.click(within(sheet).getByRole('button', { name: 'Pagar $ 304.900' }));
    expect(await screen.findByRole('heading', { name: 'Pago aprobado' })).toBeInTheDocument();
  });

  it('shows the processing state and blocks double clicks', async () => {
    let resolvePay: (value: Response) => void = () => undefined;
    (globalThis.fetch as jest.Mock).mockImplementation(
      () => new Promise<Response>((resolve) => (resolvePay = resolve)),
    );
    renderApp(<App />, summaryState(), '/checkout/summary');
    await userEvent.click(screen.getByRole('button', { name: /Pagar/ }));

    expect(screen.getByRole('button', { name: /Procesando pago/ })).toBeDisabled();
    expect(screen.getByText(/No cierres esta ventana/)).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    await act(async () => resolvePay({ ok: false, status: 503, json: async () => ({ error: 'PAYMENT_PROVIDER_UNAVAILABLE' }) } as Response));
    expect(await screen.findByRole('alert')).toHaveTextContent('pasarela de pagos no responde');
    expect(screen.getByRole('button', { name: 'Ingresar datos de la tarjeta' })).toBeInTheDocument();
  });

  it('after a reload asks for the card again and checks the real status first', async () => {
    const fetchMock = mockFetch([
      { match: is('GET', '/api/payments/TX-ABC-123'), body: transaction() },
      { match: is('GET', '/api/products'), body: [product] },
      { match: is('GET', 'acceptance-tokens'), body: acceptance },
    ]);
    const { store } = renderApp(<App />, summaryState({ cardToken: null, acceptance: null }), '/checkout/summary');
    expect(screen.getByText(/no guardamos tu tarjeta/)).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/payments/TX-ABC-123', expect.anything()));

    await userEvent.click(screen.getByRole('button', { name: 'Ingresar datos de la tarjeta' }));
    expect(store.getState().checkout.step).toBe('details');
  });

  it('redirects to the result when the reloaded transaction is already final', async () => {
    mockFetch([{ match: is('GET', '/api/payments/TX-ABC-123'), body: transaction({ status: 'DECLINED' }) }]);
    renderApp(<App />, summaryState({ cardToken: null }), '/checkout/summary');
    expect(await screen.findByRole('heading', { name: 'Pago rechazado' })).toBeInTheDocument();
  });

  it('goes to the result when the payment was already requested elsewhere', async () => {
    mockFetch([
      { match: is('POST', '/api/payments'), status: 409, body: { error: 'TRANSACTION_NOT_PAYABLE' } },
      { match: is('GET', '/api/payments/TX-ABC-123'), body: transaction() },
    ]);
    renderApp(<App />, summaryState(), '/checkout/summary');
    await userEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect(await screen.findByRole('heading', { name: 'Pago en verificación' })).toBeInTheDocument();
  });

  it('lets the user keep shopping and redirects home without a transaction', async () => {
    mockFetch([{ match: is('GET', '/api/products'), body: [product] }]);
    renderApp(<App />, summaryState(), '/checkout/summary');
    await userEvent.click(screen.getByRole('button', { name: 'Seguir comprando' }));
    expect(await screen.findByRole('heading', { name: product.name })).toBeInTheDocument();

    renderApp(<App />, state({}), '/checkout/summary');
    expect(await screen.findAllByRole('heading', { name: 'Tecnología para tu día a día' })).not.toHaveLength(0);
  });
});

describe('Screens 4 and 5: result and back to the store', () => {
  it.each([
    ['APPROVED', 'Pago aprobado', 'pedido está confirmado'],
    ['DECLINED', 'Pago rechazado', 'Fondos insuficientes'],
    ['ERROR', 'No pudimos procesar el pago', 'Fondos insuficientes'],
    ['VOIDED', 'Pago anulado', 'Fondos insuficientes'],
    ['EXPIRED', 'La reserva venció', 'Fondos insuficientes'],
  ] as const)('shows %s with reference, product and total', async (status, title, message) => {
    const tx = transaction({ status, statusMessage: 'Fondos insuficientes' });
    mockFetch([{ match: is('GET', '/api/payments/'), body: tx }]);
    renderApp(<App />, state({ checkout: { step: 'result' }, transaction: { current: tx } }), '/checkout/result');
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(message, { exact: false })).toBeInTheDocument();
    expect(screen.getByText('TX-ABC-123')).toBeInTheDocument();
    expect(screen.getByText('$ 304.900')).toBeInTheDocument();
  });

  it('polls a pending payment until the backend reports the final status', async () => {
    jest.useFakeTimers();
    mockFetch([
      { match: is('GET', '/api/payments/'), body: transaction(), once: true },
      { match: is('GET', '/api/payments/'), body: transaction(), once: true },
      { match: is('GET', '/api/payments/'), body: transaction({ status: 'APPROVED' }) },
    ]);
    renderApp(<App />, state({ transaction: { current: transaction() } }), '/checkout/result');
    expect(screen.getByRole('heading', { name: 'Pago en verificación' })).toBeInTheDocument();
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      });
    }
    expect(screen.getByRole('heading', { name: 'Pago aprobado' })).toBeInTheDocument();
    jest.useRealTimers();
  });

  it('stops polling after the maximum number of attempts', async () => {
    jest.useFakeTimers();
    const fetchMock = mockFetch([{ match: is('GET', '/api/payments/'), body: transaction() }]);
    renderApp(<App />, state({ transaction: { current: transaction() } }), '/checkout/result');
    for (let i = 0; i < MAX_POLLS + 3; i++) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      });
    }
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(MAX_POLLS + 1);
    jest.useRealTimers();
  });

  it('returns to the store, resets the checkout and reloads stock from the API', async () => {
    const tx = transaction({ status: 'APPROVED' });
    mockFetch([
      { match: is('GET', '/api/payments/'), body: tx },
      { match: is('GET', '/api/products'), body: [{ ...product, availableStock: 9 }] },
    ]);
    const { store } = renderApp(<App />, state({ checkout: { step: 'result', card }, transaction: { current: tx } }), '/checkout/result');
    await userEvent.click(await screen.findByRole('button', { name: 'Volver a la tienda' }));

    expect(await screen.findByText('9 unidades disponibles')).toBeInTheDocument();
    expect(store.getState().checkout.step).toBe('product');
    expect(store.getState().transaction.current).toBeNull();
  });

  it('shows a warning when the status cannot be refreshed and redirects without transaction', async () => {
    mockFetch([
      { match: is('GET', '/api/payments/'), reject: true },
      { match: is('GET', '/api/products'), body: [] },
    ]);
    renderApp(<App />, state({ transaction: { current: transaction({ status: 'APPROVED' }) } }), '/checkout/result');
    expect(await screen.findByRole('status', { name: '' })).toHaveTextContent('No pudimos conectar');

    renderApp(<App />, state({}), '/checkout/result');
    expect(await screen.findAllByRole('heading', { name: 'Tecnología para tu día a día' })).not.toHaveLength(0);
  });

  it('redirects unknown routes to the store', async () => {
    mockFetch([{ match: is('GET', '/api/products'), body: [] }]);
    renderApp(<App />, state({}), '/does-not-exist');
    expect(await screen.findByRole('heading', { name: 'Tecnología para tu día a día' })).toBeInTheDocument();
  });
});
