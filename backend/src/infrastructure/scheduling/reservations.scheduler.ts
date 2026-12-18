import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ExpireReservationsUseCase } from '../../application/use-cases/expire-reservations.use-case';

export const RESERVATIONS_INTERVAL_MS = 60_000;

/**
 * Local/server mode: runs the expiration job every minute.
 * On AWS the same use case is triggered by an EventBridge schedule instead.
 */
export class ReservationsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ReservationsJob');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly job: ExpireReservationsUseCase,
    private readonly enabled: boolean,
  ) {}

  onModuleInit(): void {
    if (this.enabled) {
      this.timer = setInterval(() => void this.runOnce(), RESERVATIONS_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<void> {
    try {
      const summary = await this.job.execute();
      if (summary.expired + summary.reconciled > 0) {
        this.logger.log(`expired=${summary.expired} reconciled=${summary.reconciled}`);
      }
    } catch (error) {
      this.logger.error(`Job failed: ${(error as Error).message}`);
    }
  }
}
