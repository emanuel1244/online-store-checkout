import { PrismaClient } from '@prisma/client';
import { join } from 'node:path';
import { runMigrations, splitStatements } from '../../src/infrastructure/database/migrator';
import { seed } from '../../src/infrastructure/database/seed';
import { TEST_DATABASE_URL } from './database';

const SCHEMA = 'migrator_it';
const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL.replace('schema=public', `schema=${SCHEMA}`) } } });
const MIGRATIONS = join(__dirname, '..', '..', 'prisma', 'migrations');

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${SCHEMA}"`);
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

describe('SQL migrator (used by the AWS migrate Lambda)', () => {
  it('splits statements and ignores comments', () => {
    expect(splitStatements('-- comment\nCREATE TABLE a (x int);\n\n-- other\nALTER TABLE a\n  ADD y int;\n')).toEqual([
      'CREATE TABLE a (x int)',
      'ALTER TABLE a\n  ADD y int',
    ]);
  });

  it('applies every migration once on an empty schema and is idempotent', async () => {
    expect(await runMigrations(prisma, MIGRATIONS)).toEqual([
      '20261217000000_init',
      '20261217000100_integrity_constraints',
    ]);
    expect(await runMigrations(prisma, MIGRATIONS)).toEqual([]);
    expect(await seed(prisma)).toBe(3);
    expect(await prisma.product.count()).toBe(3);
  });
});
