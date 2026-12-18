import { PayloadAction, createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { api, toApiErrorShape } from '../api/client';
import { AcceptanceTokens, ApiErrorShape, CardSummary, DeliveryInfo, Product, Transaction } from '../api/types';

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';
type ThunkConfig = { state: RootStateShape; rejectValue: ApiErrorShape };

/* ---------- product ---------- */
export interface ProductState {
  items: Product[];
  status: RequestStatus;
  error: string | null;
  selectedId: string | null;
}

export const fetchProducts = createAsyncThunk<Product[], void, ThunkConfig>('product/fetch', async (_, { rejectWithValue }) => {
  try {
    return await api.listProducts();
  } catch (error) {
    return rejectWithValue(toApiErrorShape(error));
  }
});

const productSlice = createSlice({
  name: 'product',
  initialState: { items: [], status: 'idle', error: null, selectedId: null } as ProductState,
  reducers: {
    selectProduct: (state, action: PayloadAction<string>) => {
      state.selectedId = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchProducts.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchProducts.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.items = action.payload;
      })
      .addCase(fetchProducts.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload?.message ?? 'No pudimos cargar los productos.';
      });
  },
});

/* ---------- customer (delivery data, never card data) ---------- */
export interface CustomerState {
  delivery: DeliveryInfo | null;
  customerId: string | null;
}

/* ---------- checkout ---------- */
export type CheckoutStep = 'product' | 'details' | 'summary' | 'result';

export interface CheckoutState {
  step: CheckoutStep;
  quantity: number;
  idempotencyKey: string | null;
  acceptance: AcceptanceTokens | null;
  /** Brand and last four digits only; the single-use token lives in memory and is never persisted. */
  card: CardSummary | null;
  cardToken: string | null;
  status: RequestStatus;
  error: string | null;
}

export interface SubmitCheckoutArgs {
  delivery: DeliveryInfo;
  card: CardSummary;
  cardToken: string;
}

export const fetchAcceptance = createAsyncThunk<AcceptanceTokens, void, ThunkConfig>(
  'checkout/acceptance',
  async (_, { rejectWithValue }) => {
    try {
      return await api.acceptanceTokens();
    } catch (error) {
      return rejectWithValue(toApiErrorShape(error));
    }
  },
);

/** Creates (or updates) the customer and a PENDING transaction; the server reserves stock and prices it. */
export const submitCheckout = createAsyncThunk<{ customerId: string; transaction: Transaction }, SubmitCheckoutArgs, ThunkConfig>(
  'checkout/submit',
  async ({ delivery }, { getState, rejectWithValue }) => {
    const { product, checkout } = getState();
    try {
      const customer = await api.createCustomer(delivery);
      const transaction = await api.createTransaction(
        { productId: product.selectedId as string, customerId: customer.id, quantity: checkout.quantity, delivery },
        checkout.idempotencyKey as string,
      );
      return { customerId: customer.id, transaction };
    } catch (error) {
      return rejectWithValue(toApiErrorShape(error));
    }
  },
);

/* ---------- transaction ---------- */
export interface TransactionState {
  current: Transaction | null;
  status: 'idle' | 'paying' | 'refreshing' | 'succeeded' | 'failed';
  error: ApiErrorShape | null;
}

export const payTransaction = createAsyncThunk<Transaction, void, ThunkConfig>(
  'transaction/pay',
  async (_, { getState, rejectWithValue }) => {
    const { checkout, transaction } = getState();
    try {
      return await api.pay({
        reference: transaction.current?.reference as string,
        cardToken: checkout.cardToken as string,
        installments: 1,
        acceptanceToken: checkout.acceptance?.acceptanceToken as string,
        personalDataAuthToken: checkout.acceptance?.personalDataAuthToken as string,
      });
    } catch (error) {
      return rejectWithValue(toApiErrorShape(error));
    }
  },
);

/** Asks the backend for the verified status (the backend reconciles with the provider). */
export const refreshTransaction = createAsyncThunk<Transaction, string, ThunkConfig>(
  'transaction/refresh',
  async (reference, { rejectWithValue }) => {
    try {
      return await api.paymentStatus(reference);
    } catch (error) {
      return rejectWithValue(toApiErrorShape(error));
    }
  },
);

const newIdempotencyKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const checkoutInitial: CheckoutState = {
  step: 'product',
  quantity: 1,
  idempotencyKey: null,
  acceptance: null,
  card: null,
  cardToken: null,
  status: 'idle',
  error: null,
};

const checkoutSlice = createSlice({
  name: 'checkout',
  initialState: checkoutInitial,
  reducers: {
    openDetails: (state, action: PayloadAction<{ quantity: number }>) => {
      state.step = 'details';
      state.quantity = action.payload.quantity;
      state.error = null;
      state.idempotencyKey ??= newIdempotencyKey();
    },
    closeDetails: (state) => {
      state.step = 'product';
      state.error = null;
    },
    resetCheckout: () => checkoutInitial,
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchAcceptance.fulfilled, (state, action) => {
        state.acceptance = action.payload;
      })
      .addCase(fetchAcceptance.rejected, (state, action) => {
        state.error = action.payload?.message ?? null;
      })
      .addCase(submitCheckout.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(submitCheckout.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.step = 'summary';
        state.card = action.meta.arg.card;
        state.cardToken = action.meta.arg.cardToken;
      })
      .addCase(submitCheckout.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload?.message ?? 'No pudimos crear la compra.';
        if (action.payload?.code === 'IDEMPOTENCY_CONFLICT') state.idempotencyKey = newIdempotencyKey();
      })
      .addCase(payTransaction.fulfilled, (state) => {
        state.step = 'result';
        state.cardToken = null;
      })
      .addCase(payTransaction.rejected, (state, action) => {
        // The token is single-use: after a failed attempt the card must be entered again.
        state.cardToken = null;
        if (action.payload?.code === 'TRANSACTION_NOT_PAYABLE') state.step = 'result';
      });
  },
});

const customerSlice = createSlice({
  name: 'customer',
  initialState: { delivery: null, customerId: null } as CustomerState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(submitCheckout.pending, (state, action) => {
        state.delivery = action.meta.arg.delivery;
      })
      .addCase(submitCheckout.fulfilled, (state, action) => {
        state.customerId = action.payload.customerId;
      });
  },
});

const transactionSlice = createSlice({
  name: 'transaction',
  initialState: { current: null, status: 'idle', error: null } as TransactionState,
  reducers: {
    clearTransaction: () => ({ current: null, status: 'idle', error: null }) as TransactionState,
  },
  extraReducers: (builder) => {
    builder
      .addCase(submitCheckout.fulfilled, (state, action) => {
        state.current = action.payload.transaction;
        state.status = 'idle';
        state.error = null;
      })
      .addCase(payTransaction.pending, (state) => {
        state.status = 'paying';
        state.error = null;
      })
      .addCase(refreshTransaction.pending, (state) => {
        state.status = 'refreshing';
      })
      .addCase(payTransaction.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.current = action.payload;
      })
      .addCase(refreshTransaction.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.current = action.payload;
      })
      .addCase(payTransaction.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? null;
      })
      .addCase(refreshTransaction.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? null;
      });
  },
});

export interface RootStateShape {
  product: ProductState;
  customer: CustomerState;
  checkout: CheckoutState;
  transaction: TransactionState;
}

export const { selectProduct } = productSlice.actions;
export const { openDetails, closeDetails, resetCheckout } = checkoutSlice.actions;
export const { clearTransaction } = transactionSlice.actions;

export const reducers = {
  product: productSlice.reducer,
  customer: customerSlice.reducer,
  checkout: checkoutSlice.reducer,
  transaction: transactionSlice.reducer,
};

export const selectSelectedProduct = (state: RootStateShape): Product | null =>
  state.product.items.find((item) => item.id === state.product.selectedId) ?? null;
