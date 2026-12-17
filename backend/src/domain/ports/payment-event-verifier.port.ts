import { DomainError } from '../errors/domain-error';
import { TransactionStatus } from '../value-objects/transaction-status';
import { Result } from '../../shared/result';

export const PAYMENT_EVENT_VERIFIER = Symbol('PAYMENT_EVENT_VERIFIER');

export interface VerifiedPaymentEvent {
  readonly eventKey: string;
  readonly providerTransactionId: string;
  readonly reference: string;
  readonly status: TransactionStatus;
  readonly statusMessage: string | null;
  readonly amountInCents: number;
}

export interface PaymentEventVerifier {
  /** Verifies the authenticity of a provider notification and extracts the transaction data. */
  verify(body: unknown, checksumHeader: string | undefined): Result<VerifiedPaymentEvent, DomainError>;
}
