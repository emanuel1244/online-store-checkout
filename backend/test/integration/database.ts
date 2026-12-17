import { PrismaClient } from '@prisma/client';
import { seed } from '../../prisma/seed';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://checkout:checkout@localhost:5433/checkout_test?schema=public';

export const createTestClient = (): PrismaClient =>
  new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

export const resetDatabase = async (prisma: PrismaClient): Promise<void> => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE payment_events, deliveries, orders, transactions, customers, inventory, products CASCADE',
  );
  await seed(prisma);
};
