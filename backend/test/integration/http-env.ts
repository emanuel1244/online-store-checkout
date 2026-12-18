import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TEST_DATABASE_URL } from './database';

/** Fake provider credentials: HTTP tests never call the real Sandbox. */
export const testEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  CORS_ORIGINS: 'http://localhost:5173',
  PAYMENT_API_URL: 'https://sandbox.invalid/v1',
  PAYMENT_PUBLIC_KEY: 'pub_test_fake',
  PAYMENT_PRIVATE_KEY: 'prv_test_fake',
  PAYMENT_EVENTS_SECRET: 'test_events_fake',
  PAYMENT_INTEGRITY_SECRET: 'test_integrity_fake',
  PAYMENT_POLL_ATTEMPTS: '2',
  PAYMENT_POLL_INTERVAL_MS: '0',
  RUN_SCHEDULER: 'false',
};

export const createHttpApp = async (
  customize?: (builder: ReturnType<typeof Test.createTestingModule>) => void,
): Promise<INestApplication> => {
  Object.assign(process.env, testEnv);
  // Imported lazily so the environment is in place before providers are built.
  const { AppModule } = await import('../../src/app.module');
  const { configureApp } = await import('../../src/infrastructure/http/configure-app');
  const builder = Test.createTestingModule({ imports: [AppModule] });
  customize?.(builder);
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return app;
};
