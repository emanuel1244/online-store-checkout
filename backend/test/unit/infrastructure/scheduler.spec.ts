import { ExpireReservationsUseCase } from '../../../src/application/use-cases/expire-reservations.use-case';
import {
  RESERVATIONS_INTERVAL_MS,
  ReservationsScheduler,
} from '../../../src/infrastructure/scheduling/reservations.scheduler';

const job = (impl: () => Promise<{ expired: number; reconciled: number }>) =>
  ({ execute: jest.fn(impl) }) as unknown as ExpireReservationsUseCase & { execute: jest.Mock };

describe('ReservationsScheduler', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.useRealTimers());

  it('runs the job every interval while enabled and stops on destroy', async () => {
    const expire = job(async () => ({ expired: 1, reconciled: 0 }));
    const scheduler = new ReservationsScheduler(expire, true);
    scheduler.onModuleInit();
    await jest.advanceTimersByTimeAsync(RESERVATIONS_INTERVAL_MS * 2);
    expect(expire.execute).toHaveBeenCalledTimes(2);
    scheduler.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(RESERVATIONS_INTERVAL_MS);
    expect(expire.execute).toHaveBeenCalledTimes(2);
  });

  it('does nothing when disabled', async () => {
    const expire = job(async () => ({ expired: 0, reconciled: 0 }));
    const scheduler = new ReservationsScheduler(expire, false);
    scheduler.onModuleInit();
    await jest.advanceTimersByTimeAsync(RESERVATIONS_INTERVAL_MS);
    expect(expire.execute).not.toHaveBeenCalled();
    scheduler.onModuleDestroy();
  });

  it('keeps running after a failure', async () => {
    const expire = job(async () => {
      throw new Error('db down');
    });
    await expect(new ReservationsScheduler(expire, true).runOnce()).resolves.toBeUndefined();
    const quiet = job(async () => ({ expired: 0, reconciled: 0 }));
    await expect(new ReservationsScheduler(quiet, true).runOnce()).resolves.toBeUndefined();
  });
});
