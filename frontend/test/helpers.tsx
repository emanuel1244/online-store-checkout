import { render } from '@testing-library/react';
import { ReactElement } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { Product, Transaction } from '../src/api/types';
import { createAppStore } from '../src/store';
import { RootStateShape } from '../src/store/slices';

export const product: Product = {
  id: 'p1',
  name: 'Audífonos inalámbricos ANC',
  description: 'Cancelación de ruido',
  priceInCents: 28_990_000,
  imageUrl: '/images/products/headphones.webp',
  availableStock: 10,
};

export const transaction = (overrides: Partial<Transaction> = {}): Transaction => ({
  reference: 'TX-ABC-123',
  status: 'PENDING',
  statusMessage: null,
  productId: 'p1',
  productName: product.name,
  quantity: 1,
  amountInCents: 28_990_000,
  baseFeeInCents: 500_000,
  shippingCostInCents: 1_000_000,
  totalAmountInCents: 30_490_000,
  currency: 'COP',
  orderId: 'o1',
  deliveryId: 'd1',
  expiresAt: '2026-12-17T12:15:00.000Z',
  createdAt: '2026-12-17T12:00:00.000Z',
  ...overrides,
});

export const acceptance = {
  acceptanceToken: 'acc',
  acceptancePermalink: 'https://terms.test',
  personalDataAuthToken: 'pda',
  personalDataAuthPermalink: 'https://data.test',
};

export const delivery = {
  fullName: 'Ana Gómez',
  email: 'ana@example.com',
  phone: '3001234567',
  address: 'Calle 10 # 43-12',
  city: 'Medellín',
  department: 'Antioquia',
  postalCode: '',
};

/** Builds a store state from partial slices. */
export const state = (partial: {
  product?: Partial<RootStateShape['product']>;
  customer?: Partial<RootStateShape['customer']>;
  checkout?: Partial<RootStateShape['checkout']>;
  transaction?: Partial<RootStateShape['transaction']>;
}): Partial<RootStateShape> => ({
  product: { items: [], status: 'idle', error: null, selectedId: null, ...partial.product },
  customer: { delivery: null, customerId: null, ...partial.customer },
  checkout: {
    step: 'product',
    quantity: 1,
    idempotencyKey: null,
    acceptance: null,
    card: null,
    cardToken: null,
    status: 'idle',
    error: null,
    ...partial.checkout,
  },
  transaction: { current: null, status: 'idle', error: null, ...partial.transaction },
});

export const renderApp = (ui: ReactElement, preloaded?: Partial<RootStateShape>, route = '/') => {
  const store = createAppStore(preloaded ?? state({}), window.sessionStorage);
  const utils = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[route]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {ui}
      </MemoryRouter>
    </Provider>,
  );
  return { store, ...utils };
};

type Route = { match: (url: string, init?: RequestInit) => boolean; status?: number; body?: unknown; reject?: boolean };

/** Fake fetch router: each call is answered by the first matching route (routes can be consumed once). */
export const mockFetch = (routes: Array<Route & { once?: boolean }>) => {
  const fetchMock = globalThis.fetch as jest.Mock;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const index = routes.findIndex((r) => r.match(url, init));
    if (index < 0) throw new Error(`Unexpected fetch ${url}`);
    const route = routes[index];
    if (route.once) routes.splice(index, 1);
    if (route.reject) throw new TypeError('Failed to fetch');
    const status = route.status ?? 200;
    return { ok: status < 300, status, json: async () => route.body } as Response;
  });
  return fetchMock;
};

export const is = (method: string, fragment: string) => (url: string, init?: RequestInit) =>
  (init?.method ?? 'GET') === method && url.includes(fragment);
