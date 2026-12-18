import 'reflect-metadata';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import serverlessExpress from '@vendia/serverless-express';
import type { Context, Handler } from 'aws-lambda';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { ExpireReservationsUseCase } from './application/use-cases/expire-reservations.use-case';
import { runMigrations } from './infrastructure/database/migrator';
import { seed } from './infrastructure/database/seed';
import { configureApp } from './infrastructure/http/configure-app';

/**
 * AWS Lambda entry points. Secrets are read from Secrets Manager once per container
 * (cold start) and never stored in plain Lambda environment variables.
 */
let secretsLoaded: Promise<void> | undefined;
let appPromise: Promise<INestApplication> | undefined;
let httpHandler: Handler | undefined;

const readSecret = async (client: SecretsManagerClient, id: string): Promise<Record<string, string>> => {
  const result = await client.send(new GetSecretValueCommand({ SecretId: id }));
  return JSON.parse(result.SecretString ?? '{}') as Record<string, string>;
};

const loadSecrets = (): Promise<void> =>
  (secretsLoaded ??= (async () => {
    const client = new SecretsManagerClient({});
    const [db, app] = await Promise.all([
      readSecret(client, process.env.DB_SECRET_ARN as string),
      readSecret(client, process.env.APP_SECRET_ARN as string),
    ]);
    Object.assign(process.env, app);
    const credentials = `${encodeURIComponent(db.username)}:${encodeURIComponent(db.password)}`;
    process.env.DATABASE_URL =
      `postgresql://${credentials}@${process.env.DB_HOST}:5432/${process.env.DB_NAME}` +
      '?schema=public&sslmode=require&connection_limit=1&pool_timeout=10';
  })());

const getApp = (): Promise<INestApplication> =>
  (appPromise ??= (async () => {
    await loadSecrets();
    const app = configureApp(await NestFactory.create(AppModule, { logger: ['log', 'warn', 'error'] }));
    app.getHttpAdapter().getInstance().set('trust proxy', true);
    await app.init();
    return app;
  })().catch((error: unknown) => {
    // Do not keep a broken container: the next invocation reloads secrets and retries.
    appPromise = undefined;
    secretsLoaded = undefined;
    throw error;
  }));

export const handler: Handler = async (event, context: Context, callback) => {
  if (!httpHandler) {
    const app = await getApp();
    httpHandler = serverlessExpress({ app: app.getHttpAdapter().getInstance() }) as Handler;
  }
  return httpHandler(event, context, callback);
};

/** Invoked by the deploy script: applies pending migrations and the idempotent seed. */
export const migrate: Handler = async () => {
  await loadSecrets();
  const prisma = new PrismaClient();
  try {
    const applied = await runMigrations(prisma, join(__dirname, '..', 'prisma', 'migrations'));
    const products = await seed(prisma);
    return { applied, products };
  } finally {
    await prisma.$disconnect();
  }
};

/** EventBridge schedule: expires stale reservations and reconciles pending payments. */
export const jobs: Handler = async () => {
  const app = await getApp();
  const summary = await app.get(ExpireReservationsUseCase).execute();
  console.log(JSON.stringify({ job: 'expire-reservations', ...summary }));
  return summary;
};
