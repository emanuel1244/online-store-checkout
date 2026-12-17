import { Transaction, ensurePayable } from '../../domain/entities/transaction';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import { PaymentGateway, ProviderTransaction } from '../../domain/ports/payment-gateway.port';
import { CheckoutSettings, Clock } from '../../domain/ports/system.port';
import { TransactionRepository } from '../../domain/ports/transaction-repository.port';
import { isFinalStatus } from '../../domain/value-objects/transaction-status';
import { AsyncResult, Railway, err, ok } from '../../shared/result';
import { PaymentOutcomeService } from '../services/payment-outcome.service';

export interface ProcessPaymentCommand {
  readonly reference: string;
  readonly cardToken: string;
  readonly installments: number;
  readonly acceptanceToken: string;
  readonly personalDataAuthToken: string;
}

export class ProcessPaymentUseCase {
  constructor(
    private readonly transactions: TransactionRepository,
    private readonly gateway: PaymentGateway,
    private readonly outcomes: PaymentOutcomeService,
    private readonly clock: Clock,
    private readonly settings: CheckoutSettings,
  ) {}

  execute(command: ProcessPaymentCommand): AsyncResult<Transaction, DomainError> {
    return Railway.from(this.load(command.reference))
      .andThen((transaction) => ensurePayable(transaction, this.clock.now()))
      .andThen((transaction) => this.claim(transaction))
      .andThen((transaction) => this.charge(transaction, command))
      .run();
  }

  private async load(reference: string): AsyncResult<Transaction, DomainError> {
    const transaction = await this.transactions.findByReference(reference);
    return transaction ? ok(transaction) : err(Errors.transactionNotFound());
  }

  /** Only one payment request can win the claim, which protects against double clicks and retries. */
  private async claim(transaction: Transaction): AsyncResult<Transaction, DomainError> {
    const claimed = await this.transactions.claimPaymentRequest(
      transaction.reference,
      this.clock.now(),
    );
    return claimed
      ? ok(transaction)
      : err(Errors.transactionNotPayable('A payment was already requested for this transaction'));
  }

  private async charge(
    transaction: Transaction,
    command: ProcessPaymentCommand,
  ): AsyncResult<Transaction, DomainError> {
    const created = await this.gateway.createCardPayment({
      reference: transaction.reference,
      amountInCents: transaction.totalAmountInCents,
      currency: transaction.currency,
      customerEmail: transaction.customerEmail,
      cardToken: command.cardToken,
      installments: command.installments,
      acceptanceToken: command.acceptanceToken,
      personalDataAuthToken: command.personalDataAuthToken,
    });

    if (!created.success) {
      return created.error.code === 'PAYMENT_REJECTED_BY_PROVIDER'
        ? this.markRejected(transaction, created.error.message)
        : // Outcome unknown: keep it PENDING; webhook or reconciliation will resolve it.
          ok(transaction);
    }

    await this.transactions.attachProviderTransaction(transaction.reference, created.value.id);
    const latest = await this.waitForFinalStatus(created.value);
    const applied = await this.outcomes.applyProviderStatus(
      { ...transaction, providerTransactionId: created.value.id },
      latest,
      'PAYMENT',
      `payment:${latest.id}:${latest.status}`,
    );
    return applied.success ? ok(applied.value.transaction) : applied;
  }

  private async markRejected(
    transaction: Transaction,
    message: string,
  ): AsyncResult<Transaction, DomainError> {
    const result = await this.transactions.applyOutcome(transaction.reference, {
      status: 'ERROR',
      statusMessage: message,
      providerTransactionId: null,
      eventKey: `rejected:${transaction.reference}`,
      source: 'PAYMENT',
    });
    return result ? ok(result.transaction) : err(Errors.transactionNotFound());
  }

  /** The provider never answers synchronously; poll for a short time before returning PENDING. */
  private async waitForFinalStatus(initial: ProviderTransaction): Promise<ProviderTransaction> {
    let latest = initial;
    for (
      let attempt = 0;
      attempt < this.settings.paymentPollAttempts && !isFinalStatus(latest.status);
      attempt++
    ) {
      await this.clock.sleep(this.settings.paymentPollIntervalMs);
      const polled = await this.gateway.getTransaction(initial.id);
      if (polled.success) {
        latest = polled.value;
      }
    }
    return latest;
  }
}
