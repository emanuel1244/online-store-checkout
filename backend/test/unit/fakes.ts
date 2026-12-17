import { Customer, NewCustomer } from '../../src/domain/entities/customer';
import { Delivery, Order } from '../../src/domain/entities/delivery';
import { Product } from '../../src/domain/entities/product';
import { Transaction } from '../../src/domain/entities/transaction';
import { DomainError, Errors } from '../../src/domain/errors/domain-error';
import { CustomerRepository } from '../../src/domain/ports/customer-repository.port';
import { ProductRepository } from '../../src/domain/ports/product-repository.port';
import { CheckoutSettings, Clock, ReferenceGenerator } from '../../src/domain/ports/system.port';
import {
  NewPendingTransaction,
  OutcomeApplication,
  PaymentOutcome,
  TransactionRepository,
} from '../../src/domain/ports/transaction-repository.port';
import {
  AcceptanceTokens,
  CardPaymentRequest,
  PaymentGateway,
  ProviderTransaction,
} from '../../src/domain/ports/payment-gateway.port';
import { TransactionStatus, consumesStock } from '../../src/domain/value-objects/transaction-status';
import { Result, err, ok } from '../../src/shared/result';

export const NOW = new Date('2026-12-17T12:00:00.000Z');

export const settings: CheckoutSettings = {
  baseFeeInCents: 500_000,
  shippingCostInCents: 1_000_000,
  currency: 'COP',
  reservationTtlMinutes: 15,
  paymentPollAttempts: 3,
  paymentPollIntervalMs: 0,
};

export class FakeClock implements Clock {
  current = NOW;
  sleeps = 0;
  now(): Date {
    return this.current;
  }
  async sleep(): Promise<void> {
    this.sleeps++;
  }
}

export class SequentialReferences implements ReferenceGenerator {
  private counter = 0;
  next(): string {
    this.counter++;
    return `REF-${this.counter}`;
  }
}

export const buildProduct = (overrides: Partial<Product> = {}): Product => ({
  id: 'product-1',
  name: 'Wireless Headphones',
  description: 'Noise cancelling',
  priceInCents: 25_000_000,
  imageUrl: 'https://example.com/p.webp',
  active: true,
  availableStock: 3,
  ...overrides,
});

export const buildCustomer = (overrides: Partial<Customer> = {}): Customer => ({
  id: 'customer-1',
  fullName: 'Ana Gómez',
  email: 'ana@example.com',
  phone: '3001234567',
  ...overrides,
});

export const shipping = {
  recipientName: 'Ana Gómez',
  address: 'Calle 1 # 2-3',
  city: 'Medellín',
  department: 'Antioquia',
  postalCode: '050001',
  phone: '3001234567',
};

export class InMemoryProducts implements ProductRepository {
  constructor(public readonly items: Product[] = [buildProduct()]) {}
  async findAllActive(): Promise<Product[]> {
    return this.items.filter((p) => p.active);
  }
  async findById(id: string): Promise<Product | null> {
    return this.items.find((p) => p.id === id) ?? null;
  }
}

export class InMemoryCustomers implements CustomerRepository {
  constructor(public readonly items: Customer[] = [buildCustomer()]) {}
  async upsertByEmail(customer: NewCustomer): Promise<Customer> {
    const index = this.items.findIndex((c) => c.email === customer.email);
    if (index >= 0) {
      this.items[index] = { ...this.items[index], ...customer };
      return this.items[index];
    }
    const created = { id: `customer-${this.items.length + 1}`, ...customer };
    this.items.push(created);
    return created;
  }
  async findById(id: string): Promise<Customer | null> {
    return this.items.find((c) => c.id === id) ?? null;
  }
}

interface StoredTransaction {
  transaction: Transaction;
  idempotencyKey: string | null;
  order: Order;
  delivery: Delivery;
}

/** In-memory double that reproduces the atomic rules of the Prisma repository. */
export class InMemoryTransactions implements TransactionRepository {
  readonly stored: StoredTransaction[] = [];
  readonly events = new Set<string>();
  /** reserved units per product */
  readonly reserved = new Map<string, number>();
  failNextCreateWithConflict = false;

  constructor(private readonly products: InMemoryProducts, private readonly customers: InMemoryCustomers) {}

  async findByReference(reference: string): Promise<Transaction | null> {
    return this.stored.find((s) => s.transaction.reference === reference)?.transaction ?? null;
  }

  async findByIdempotencyKey(key: string): Promise<Transaction | null> {
    return this.stored.find((s) => s.idempotencyKey === key)?.transaction ?? null;
  }

  async createWithReservation(input: NewPendingTransaction): Promise<Result<Transaction, DomainError>> {
    if (this.failNextCreateWithConflict) {
      this.failNextCreateWithConflict = false;
      return err(Errors.idempotencyConflict());
    }
    const productIndex = this.products.items.findIndex((p) => p.id === input.productId);
    const product = this.products.items[productIndex];
    if (product.availableStock < input.quantity) {
      return err(Errors.insufficientStock());
    }
    this.products.items[productIndex] = {
      ...product,
      availableStock: product.availableStock - input.quantity,
    };
    this.reserved.set(product.id, (this.reserved.get(product.id) ?? 0) + input.quantity);
    const customer = this.customers.items.find((c) => c.id === input.customerId);
    const id = `tx-${this.stored.length + 1}`;
    const order: Order = {
      id: `order-${this.stored.length + 1}`,
      transactionId: id,
      customerId: input.customerId,
      productId: input.productId,
      quantity: input.quantity,
      status: 'PENDING',
      deliveryId: `delivery-${this.stored.length + 1}`,
    };
    const delivery: Delivery = { ...input.shipping, id: order.deliveryId!, orderId: order.id, status: 'PENDING' };
    const transaction: Transaction = {
      id,
      reference: input.reference,
      customerId: input.customerId,
      customerEmail: customer?.email ?? '',
      productId: input.productId,
      productName: product.name,
      quantity: input.quantity,
      amountInCents: input.amountInCents,
      baseFeeInCents: input.baseFeeInCents,
      shippingCostInCents: input.shippingCostInCents,
      totalAmountInCents: input.totalAmountInCents,
      currency: input.currency,
      status: 'PENDING',
      statusMessage: null,
      providerTransactionId: null,
      paymentRequestedAt: null,
      expiresAt: input.expiresAt,
      orderId: order.id,
      deliveryId: delivery.id,
      createdAt: NOW,
    };
    this.stored.push({ transaction, idempotencyKey: input.idempotencyKey, order, delivery });
    return ok(transaction);
  }

  async claimPaymentRequest(reference: string, now: Date): Promise<boolean> {
    const entry = this.stored.find((s) => s.transaction.reference === reference);
    if (!entry || entry.transaction.paymentRequestedAt !== null || entry.transaction.status !== 'PENDING') {
      return false;
    }
    entry.transaction = { ...entry.transaction, paymentRequestedAt: now };
    return true;
  }

  async attachProviderTransaction(reference: string, providerTransactionId: string): Promise<void> {
    const entry = this.stored.find((s) => s.transaction.reference === reference)!;
    entry.transaction = { ...entry.transaction, providerTransactionId };
  }

  async applyOutcome(reference: string, outcome: PaymentOutcome): Promise<OutcomeApplication | null> {
    const entry = this.stored.find((s) => s.transaction.reference === reference);
    if (!entry) {
      return null;
    }
    this.events.add(outcome.eventKey);
    if (entry.transaction.status !== 'PENDING') {
      return { applied: false, transaction: entry.transaction };
    }
    const { productId, quantity } = entry.transaction;
    this.reserved.set(productId, (this.reserved.get(productId) ?? 0) - quantity);
    const approved = consumesStock(outcome.status);
    if (!approved) {
      const index = this.products.items.findIndex((p) => p.id === productId);
      this.products.items[index] = {
        ...this.products.items[index],
        availableStock: this.products.items[index].availableStock + quantity,
      };
    }
    entry.order = { ...entry.order, status: approved ? 'CONFIRMED' : 'CANCELLED' };
    entry.delivery = { ...entry.delivery, status: approved ? 'ASSIGNED' : 'CANCELLED' };
    entry.transaction = {
      ...entry.transaction,
      status: outcome.status,
      statusMessage: outcome.statusMessage,
      providerTransactionId: outcome.providerTransactionId ?? entry.transaction.providerTransactionId,
    };
    return { applied: true, transaction: entry.transaction };
  }

  async findExpiredWithoutPayment(now: Date, staleClaimBefore: Date): Promise<Transaction[]> {
    return this.stored
      .map((s) => s.transaction)
      .filter(
        (t) =>
          t.status === 'PENDING' &&
          t.providerTransactionId === null &&
          t.expiresAt < now &&
          (t.paymentRequestedAt === null || t.paymentRequestedAt < staleClaimBefore),
      );
  }

  async findPendingWithProvider(createdBefore: Date): Promise<Transaction[]> {
    return this.stored
      .map((s) => s.transaction)
      .filter((t) => t.status === 'PENDING' && t.providerTransactionId !== null && t.createdAt <= createdBefore);
  }

  async findOrderById(id: string): Promise<Order | null> {
    return this.stored.find((s) => s.order.id === id)?.order ?? null;
  }

  async findDeliveryById(id: string): Promise<Delivery | null> {
    return this.stored.find((s) => s.delivery.id === id)?.delivery ?? null;
  }
}

/** Scriptable payment gateway double: each call pops the next scripted response. */
export class FakeGateway implements PaymentGateway {
  createResponses: Result<ProviderTransaction, DomainError>[] = [];
  getResponses: Result<ProviderTransaction, DomainError>[] = [];
  acceptance: Result<AcceptanceTokens, DomainError> = ok({
    acceptanceToken: 'acc',
    acceptancePermalink: 'https://example.com/terms.pdf',
    personalDataAuthToken: 'pda',
    personalDataAuthPermalink: 'https://example.com/data.pdf',
  });
  readonly requests: CardPaymentRequest[] = [];
  getCalls = 0;

  async getAcceptanceTokens(): Promise<Result<AcceptanceTokens, DomainError>> {
    return this.acceptance;
  }

  async createCardPayment(request: CardPaymentRequest): Promise<Result<ProviderTransaction, DomainError>> {
    this.requests.push(request);
    return this.createResponses.shift() ?? err(Errors.paymentProviderUnavailable());
  }

  async getTransaction(): Promise<Result<ProviderTransaction, DomainError>> {
    this.getCalls++;
    return this.getResponses.shift() ?? err(Errors.paymentProviderUnavailable());
  }
}

export const providerTx = (
  status: TransactionStatus,
  overrides: Partial<ProviderTransaction> = {},
): ProviderTransaction => ({
  id: 'prov-1',
  reference: 'REF-1',
  status,
  statusMessage: null,
  amountInCents: 26_500_000,
  ...overrides,
});
