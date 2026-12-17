import { Transaction } from '../../domain/entities/transaction';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import { ProviderTransaction } from '../../domain/ports/payment-gateway.port';
import {
  PaymentOutcome,
  TransactionRepository,
} from '../../domain/ports/transaction-repository.port';
import { isFinalStatus } from '../../domain/value-objects/transaction-status';
import { AsyncResult, err, ok } from '../../shared/result';

export interface AppliedOutcome {
  readonly applied: boolean;
  readonly transaction: Transaction;
}

/**
 * Applies a status reported by the payment provider to a local transaction.
 * Checks that the provider data matches what the server charged before trusting it.
 */
export class PaymentOutcomeService {
  constructor(private readonly transactions: TransactionRepository) {}

  async applyProviderStatus(
    transaction: Transaction,
    provider: ProviderTransaction,
    source: PaymentOutcome['source'],
    eventKey: string,
  ): AsyncResult<AppliedOutcome, DomainError> {
    if (provider.reference !== transaction.reference) {
      return err(Errors.eventMismatch('Provider reference does not match the transaction'));
    }
    if (provider.amountInCents !== transaction.totalAmountInCents) {
      return err(Errors.eventMismatch('Provider amount does not match the transaction total'));
    }
    if (
      transaction.providerTransactionId !== null &&
      transaction.providerTransactionId !== provider.id
    ) {
      return err(Errors.eventMismatch('Provider transaction id does not match'));
    }
    if (!isFinalStatus(provider.status)) {
      return ok({ applied: false, transaction });
    }
    const result = await this.transactions.applyOutcome(transaction.reference, {
      status: provider.status,
      statusMessage: provider.statusMessage,
      providerTransactionId: provider.id,
      eventKey,
      source,
    });
    return result ? ok(result) : err(Errors.transactionNotFound());
  }
}
