import { Clock } from '../../domain/ports/system.port';
import { TransactionRepository } from '../../domain/ports/transaction-repository.port';
import { GetPaymentStatusUseCase } from './payment-status.use-cases';

export interface ExpirationSummary {
  readonly expired: number;
  readonly reconciled: number;
}

/** A claimed payment whose provider call never returned is left alone for this long (webhook may still arrive). */
const STALE_CLAIM_MINUTES = 60;
const RECONCILE_AFTER_MINUTES = 2;
const BATCH_SIZE = 50;

/**
 * Scheduled job:
 * - releases stock of PENDING transactions that expired without reaching the provider;
 * - asks the provider about PENDING transactions that did reach it.
 */
export class ExpireReservationsUseCase {
  constructor(
    private readonly transactions: TransactionRepository,
    private readonly paymentStatus: GetPaymentStatusUseCase,
    private readonly clock: Clock,
  ) {}

  async execute(): Promise<ExpirationSummary> {
    const now = this.clock.now();
    const staleClaimBefore = new Date(now.getTime() - STALE_CLAIM_MINUTES * 60_000);
    const expiredCandidates = await this.transactions.findExpiredWithoutPayment(
      now,
      staleClaimBefore,
      BATCH_SIZE,
    );

    let expired = 0;
    for (const transaction of expiredCandidates) {
      const result = await this.transactions.applyOutcome(transaction.reference, {
        status: 'EXPIRED',
        statusMessage: 'Reservation expired before payment',
        providerTransactionId: null,
        eventKey: `expire:${transaction.reference}`,
        source: 'EXPIRATION',
      });
      if (result?.applied) {
        expired++;
      }
    }

    const pending = await this.transactions.findPendingWithProvider(
      new Date(now.getTime() - RECONCILE_AFTER_MINUTES * 60_000),
      BATCH_SIZE,
    );
    let reconciled = 0;
    for (const transaction of pending) {
      const result = await this.paymentStatus.execute(transaction.reference);
      if (result.success && result.value.status !== 'PENDING') {
        reconciled++;
      }
    }
    return { expired, reconciled };
  }
}
