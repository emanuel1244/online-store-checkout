import { RootStateShape } from './slices';

export const STORAGE_KEY = 'checkout-progress-v1';

/**
 * Only what is needed to resume after a reload: step, selected product, quantity,
 * delivery data, card brand/last four and the transaction reference.
 * Card number, CVC and the card token are never written. sessionStorage is cleared when the tab closes.
 */
type PersistedProgress = {
  product: Pick<RootStateShape['product'], 'selectedId'>;
  customer: RootStateShape['customer'];
  checkout: Pick<RootStateShape['checkout'], 'step' | 'quantity' | 'idempotencyKey' | 'card'>;
  transaction: Pick<RootStateShape['transaction'], 'current'>;
};

const pick = (state: RootStateShape): PersistedProgress => ({
  product: { selectedId: state.product.selectedId },
  customer: state.customer,
  checkout: {
    step: state.checkout.step,
    quantity: state.checkout.quantity,
    idempotencyKey: state.checkout.idempotencyKey,
    card: state.checkout.card,
  },
  transaction: { current: state.transaction.current },
});

let lastSaved = '';

export const saveProgress = (state: RootStateShape, storage: Storage): void => {
  const serialized = JSON.stringify(pick(state));
  if (serialized === lastSaved) return;
  lastSaved = serialized;
  try {
    storage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Storage full or disabled (private mode): the app still works without recovery.
  }
};

export const loadProgress = (storage: Storage): Partial<RootStateShape> | undefined => {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as PersistedProgress;
    return {
      product: { items: [], status: 'idle', error: null, selectedId: saved.product.selectedId },
      customer: saved.customer,
      checkout: {
        ...saved.checkout,
        acceptance: null,
        cardToken: null,
        status: 'idle',
        error: null,
      },
      transaction: { current: saved.transaction.current, status: 'idle', error: null },
    };
  } catch {
    storage.removeItem(STORAGE_KEY);
    return undefined;
  }
};
