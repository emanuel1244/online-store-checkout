import { Transaction } from '../../domain/entities/transaction';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import {
  PaymentEventVerifier,
  VerifiedPaymentEvent,
} from '../../domain/ports/payment-event-verifier.port';
import { AcceptanceTokens, PaymentGateway } from '../../domain/ports/payment-gateway.port';
import { TransactionRepository } from '../../domain/ports/transaction-repository.port';
import { AsyncResult, Railway, err, ok } from '../../shared/result';
import { AppliedOutcome, PaymentOutcomeService } from '../services/payment-outcome.service';

export class GetTransactionUseCase {
  constructor(private readonly transactions: TransactionRepository) {}

  async execute(reference: string): AsyncResult<Transaction, DomainError> {
    const transaction = await this.transactions.findByReference(reference);
    return transaction ? ok(transaction) : err(Errors.transactionNotFound());
  }
}

/** Returns the payment status, asking the provider when the local record is still pending. */
export class GetPaymentStatusUseCase {
  constructor(
    private readonly transactions: TransactionRepository,
    private readonly gateway: PaymentGateway,
    private readonly outcomes: PaymentOutcomeService,
  ) {}

  async execute(reference: string): AsyncResult<Transaction, DomainError> {
    const transaction = await this.transactions.findByReference(reference);
    if (!transaction) {
      return err(Errors.transactionNotFound());
    }
    if (transaction.status !== 'PENDING' || transaction.providerTransactionId === null) {
      return ok(transaction);
    }
    const provider = await this.gateway.getTransaction(transaction.providerTransactionId);
    if (!provider.success) {
      return ok(transaction);
    }
    const applied = await this.outcomes.applyProviderStatus(
      transaction,
      provider.value,
      'RECONCILIATION',
      `reconcile:${provider.value.id}:${provider.value.status}`,
    );
    return applied.success ? ok(applied.value.transaction) : applied;
  }
}

export interface HandlePaymentEventCommand {
  readonly body: unknown;
  readonly checksumHeader: string | undefined;
}

export class HandlePaymentEventUseCase {
  constructor(
    private readonly verifier: PaymentEventVerifier,
    private readonly transactions: TransactionRepository,
    private readonly outcomes: PaymentOutcomeService,
  ) {}

  execute(command: HandlePaymentEventCommand): AsyncResult<AppliedOutcome, DomainError> {
    return Railway.from(this.verifier.verify(command.body, command.checksumHeader))
      .andThen((event) => this.loadTransaction(event))
      .andThen(({ event, transaction }) =>
        this.outcomes.applyProviderStatus(
          transaction,
          {
            id: event.providerTransactionId,
            reference: event.reference,
            status: event.status,
            statusMessage: event.statusMessage,
            amountInCents: event.amountInCents,
          },
          'WEBHOOK',
          event.eventKey,
        ),
      )
      .run();
  }

  private async loadTransaction(
    event: VerifiedPaymentEvent,
  ): AsyncResult<{ event: VerifiedPaymentEvent; transaction: Transaction }, DomainError> {
    const transaction = await this.transactions.findByReference(event.reference);
    return transaction ? ok({ event, transaction }) : err(Errors.transactionNotFound());
  }
}

export class GetAcceptanceTokensUseCase {
  constructor(private readonly gateway: PaymentGateway) {}

  execute(): AsyncResult<AcceptanceTokens, DomainError> {
    return this.gateway.getAcceptanceTokens();
  }
}
