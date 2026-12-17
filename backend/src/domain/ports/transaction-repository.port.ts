import { DomainError } from '../errors/domain-error';
import { PriceBreakdown, Transaction } from '../entities/transaction';
import { Delivery, Order, ShippingAddress } from '../entities/delivery';
import { FinalTransactionStatus } from '../value-objects/transaction-status';
import { Result } from '../../shared/result';

export const TRANSACTION_REPOSITORY = Symbol('TRANSACTION_REPOSITORY');

export interface NewPendingTransaction extends PriceBreakdown {
  readonly reference: string;
  readonly idempotencyKey: string | null;
  readonly customerId: string;
  readonly productId: string;
  readonly quantity: number;
  readonly currency: string;
  readonly expiresAt: Date;
  readonly shipping: ShippingAddress;
}

export interface PaymentOutcome {
  readonly status: FinalTransactionStatus;
  readonly statusMessage: string | null;
  readonly providerTransactionId: string | null;
  /** Unique key of the notification/poll that produced the outcome; used for de-duplication. */
  readonly eventKey: string;
  readonly source: 'WEBHOOK' | 'PAYMENT' | 'RECONCILIATION' | 'EXPIRATION';
}

export interface OutcomeApplication {
  /** false when the transaction was already final (duplicate or late notification). */
  readonly applied: boolean;
  readonly transaction: Transaction;
}

export interface TransactionRepository {
  findByReference(reference: string): Promise<Transaction | null>;
  findByIdempotencyKey(key: string): Promise<Transaction | null>;

  /**
   * Atomically reserves stock and creates the PENDING transaction with its pending order and delivery.
   * Fails with INSUFFICIENT_STOCK when the reservation cannot be made.
   */
  createWithReservation(input: NewPendingTransaction): Promise<Result<Transaction, DomainError>>;

  /** Atomically marks that a payment was requested. Returns false if another request already claimed it. */
  claimPaymentRequest(reference: string, now: Date): Promise<boolean>;

  attachProviderTransaction(reference: string, providerTransactionId: string): Promise<void>;

  /**
   * Atomically moves a PENDING transaction to a final status and applies its effects
   * (stock consumption or release, order and delivery status). Idempotent.
   */
  applyOutcome(reference: string, outcome: PaymentOutcome): Promise<OutcomeApplication | null>;

  /** PENDING transactions past their expiration that never reached the provider. */
  findExpiredWithoutPayment(now: Date, staleClaimBefore: Date, limit: number): Promise<Transaction[]>;

  /** PENDING transactions that reached the provider and still need reconciliation. */
  findPendingWithProvider(createdBefore: Date, limit: number): Promise<Transaction[]>;

  findOrderById(id: string): Promise<Order | null>;
  findDeliveryById(id: string): Promise<Delivery | null>;
}
