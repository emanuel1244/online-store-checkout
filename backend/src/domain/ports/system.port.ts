export const CLOCK = Symbol('CLOCK');
export const REFERENCE_GENERATOR = Symbol('REFERENCE_GENERATOR');
export const CHECKOUT_SETTINGS = Symbol('CHECKOUT_SETTINGS');

export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export interface ReferenceGenerator {
  next(): string;
}

export interface CheckoutSettings {
  readonly baseFeeInCents: number;
  readonly shippingCostInCents: number;
  readonly currency: string;
  readonly reservationTtlMinutes: number;
  readonly paymentPollAttempts: number;
  readonly paymentPollIntervalMs: number;
}
