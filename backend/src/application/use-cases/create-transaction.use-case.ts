import { Customer } from '../../domain/entities/customer';
import { ShippingAddress } from '../../domain/entities/delivery';
import { Product, ensureSellable, ensureStock } from '../../domain/entities/product';
import { Transaction, calculatePrice } from '../../domain/entities/transaction';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import { CustomerRepository } from '../../domain/ports/customer-repository.port';
import { ProductRepository } from '../../domain/ports/product-repository.port';
import { CheckoutSettings, Clock, ReferenceGenerator } from '../../domain/ports/system.port';
import { TransactionRepository } from '../../domain/ports/transaction-repository.port';
import { validateQuantity } from '../../domain/value-objects/quantity';
import { AsyncResult, Railway, Result, err, ok } from '../../shared/result';

export interface CreateTransactionCommand {
  readonly productId: string;
  readonly customerId: string;
  readonly quantity: number;
  readonly shipping: ShippingAddress;
  readonly idempotencyKey: string | null;
}

interface Context {
  readonly product: Product;
  readonly customer: Customer;
}

export class CreateTransactionUseCase {
  constructor(
    private readonly products: ProductRepository,
    private readonly customers: CustomerRepository,
    private readonly transactions: TransactionRepository,
    private readonly references: ReferenceGenerator,
    private readonly clock: Clock,
    private readonly settings: CheckoutSettings,
  ) {}

  async execute(command: CreateTransactionCommand): AsyncResult<Transaction, DomainError> {
    const replay = await this.findReplay(command);
    if (replay) {
      return replay;
    }

    return Railway.from(validateQuantity(command.quantity))
      .andThen(() => this.loadProduct(command.productId))
      .andThen(ensureSellable)
      .andThen((product) => ensureStock(product, command.quantity))
      .andThen((product) => this.loadCustomer(product, command.customerId))
      .andThen((context) => this.reserve(context, command))
      .run();
  }

  /** The same idempotency key returns the original transaction instead of reserving stock twice. */
  private async findReplay(
    command: CreateTransactionCommand,
  ): Promise<Result<Transaction, DomainError> | null> {
    if (!command.idempotencyKey) {
      return null;
    }
    const existing = await this.transactions.findByIdempotencyKey(command.idempotencyKey);
    if (!existing) {
      return null;
    }
    const sameRequest =
      existing.productId === command.productId &&
      existing.customerId === command.customerId &&
      existing.quantity === command.quantity;
    return sameRequest ? ok(existing) : err(Errors.idempotencyConflict());
  }

  private async loadProduct(productId: string): AsyncResult<Product, DomainError> {
    const product = await this.products.findById(productId);
    return product ? ok(product) : err(Errors.productNotFound());
  }

  private async loadCustomer(
    product: Product,
    customerId: string,
  ): AsyncResult<Context, DomainError> {
    const customer = await this.customers.findById(customerId);
    return customer ? ok({ product, customer }) : err(Errors.customerNotFound());
  }

  private async reserve(
    { product, customer }: Context,
    command: CreateTransactionCommand,
  ): AsyncResult<Transaction, DomainError> {
    const price = calculatePrice(
      product.priceInCents,
      command.quantity,
      this.settings.baseFeeInCents,
      this.settings.shippingCostInCents,
    );
    const expiresAt = new Date(
      this.clock.now().getTime() + this.settings.reservationTtlMinutes * 60_000,
    );
    const created = await this.transactions.createWithReservation({
      ...price,
      reference: this.references.next(),
      idempotencyKey: command.idempotencyKey,
      customerId: customer.id,
      productId: product.id,
      quantity: command.quantity,
      currency: this.settings.currency,
      expiresAt,
      shipping: command.shipping,
    });
    const lostIdempotencyRace =
      !created.success && created.error.code === 'IDEMPOTENCY_CONFLICT' && command.idempotencyKey;
    if (lostIdempotencyRace) {
      // A concurrent request with the same key was stored first: return its transaction.
      return (await this.findReplay(command)) ?? created;
    }
    return created;
  }
}
