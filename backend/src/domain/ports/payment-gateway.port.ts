import { DomainError } from '../errors/domain-error';
import { TransactionStatus } from '../value-objects/transaction-status';
import { Result } from '../../shared/result';

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export interface AcceptanceTokens {
  readonly acceptanceToken: string;
  readonly acceptancePermalink: string;
  readonly personalDataAuthToken: string;
  readonly personalDataAuthPermalink: string;
}

export interface CardPaymentRequest {
  readonly reference: string;
  readonly amountInCents: number;
  readonly currency: string;
  readonly customerEmail: string;
  readonly cardToken: string;
  readonly installments: number;
  readonly acceptanceToken: string;
  readonly personalDataAuthToken: string;
}

export interface ProviderTransaction {
  readonly id: string;
  readonly reference: string;
  readonly status: TransactionStatus;
  readonly statusMessage: string | null;
  readonly amountInCents: number;
}

export interface PaymentGateway {
  getAcceptanceTokens(): Promise<Result<AcceptanceTokens, DomainError>>;
  /** Errors: PAYMENT_REJECTED_BY_PROVIDER (request refused, nothing charged) or PAYMENT_PROVIDER_UNAVAILABLE (outcome unknown). */
  createCardPayment(request: CardPaymentRequest): Promise<Result<ProviderTransaction, DomainError>>;
  getTransaction(providerTransactionId: string): Promise<Result<ProviderTransaction, DomainError>>;
}
