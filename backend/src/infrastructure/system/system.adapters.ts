import { randomBytes } from 'node:crypto';
import { Clock, ReferenceGenerator } from '../../domain/ports/system.port';

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/** Unguessable reference: it is the only key a buyer needs to query their transaction. */
export class RandomReferenceGenerator implements ReferenceGenerator {
  next(): string {
    return `TX-${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`.toUpperCase();
  }
}
