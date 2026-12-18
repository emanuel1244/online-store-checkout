import { CheckoutSettings } from '../../domain/ports/system.port';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface PaymentProviderConfig {
  readonly apiUrl: string;
  readonly publicKey: string;
  readonly privateKey: string;
  readonly eventsSecret: string;
  readonly integritySecret: string;
}

export interface AppConfig {
  readonly nodeEnv: string;
  readonly port: number;
  readonly corsOrigins: string[];
  /** In-process expiration job (local server). Disabled on Lambda, where EventBridge triggers it. */
  readonly runScheduler: boolean;
  readonly checkout: CheckoutSettings;
  readonly paymentProvider: PaymentProviderConfig;
}

type Env = Record<string, string | undefined>;

const required = (env: Env, name: string): string => {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
};

const integer = (env: Env, name: string, fallback: number): number => {
  const raw = env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Environment variable ${name} must be a non-negative integer`);
  }
  return value;
};

/** Reads and validates configuration once at startup; the app refuses to start with bad config. */
export const loadConfig = (env: Env = process.env): AppConfig => {
  required(env, 'DATABASE_URL');
  const apiUrl = required(env, 'PAYMENT_API_URL');
  const publicKey = required(env, 'PAYMENT_PUBLIC_KEY');
  if (/prod/i.test(publicKey) || /production/i.test(apiUrl)) {
    throw new Error('Only Sandbox payment credentials are allowed');
  }
  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: integer(env, 'PORT', 3000),
    corsOrigins: required(env, 'CORS_ORIGINS')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    runScheduler: env.RUN_SCHEDULER?.trim().toLowerCase() !== 'false',
    checkout: {
      baseFeeInCents: integer(env, 'BASE_FEE_IN_CENTS', 500_000),
      shippingCostInCents: integer(env, 'SHIPPING_COST_IN_CENTS', 1_000_000),
      currency: 'COP',
      reservationTtlMinutes: integer(env, 'RESERVATION_TTL_MINUTES', 15),
      paymentPollAttempts: integer(env, 'PAYMENT_POLL_ATTEMPTS', 5),
      paymentPollIntervalMs: integer(env, 'PAYMENT_POLL_INTERVAL_MS', 1_500),
    },
    paymentProvider: {
      apiUrl: apiUrl.replace(/\/+$/, ''),
      publicKey,
      privateKey: required(env, 'PAYMENT_PRIVATE_KEY'),
      eventsSecret: required(env, 'PAYMENT_EVENTS_SECRET'),
      integritySecret: required(env, 'PAYMENT_INTEGRITY_SECRET'),
    },
  };
};
