import { PrismaClient } from '@prisma/client';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Applies the versioned SQL migrations from prisma/migrations inside AWS Lambda,
 * where the Prisma CLI cannot run (read-only filesystem, no schema engine binary).
 * Each migration runs in its own transaction and is recorded in "_app_migrations".
 */
export const splitStatements = (sql: string): string[] =>
  sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((chunk) =>
      chunk
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter(Boolean);

export async function runMigrations(prisma: PrismaClient, dir: string): Promise<string[]> {
  await prisma.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS "_app_migrations" ("name" VARCHAR(255) PRIMARY KEY, "applied_at" TIMESTAMPTZ NOT NULL DEFAULT now())',
  );
  const applied = await prisma.$queryRawUnsafe<{ name: string }[]>('SELECT "name" FROM "_app_migrations"');
  const done = new Set(applied.map((row) => row.name));
  const pending = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !done.has(entry.name))
    .map((entry) => entry.name)
    .sort();

  for (const name of pending) {
    const statements = splitStatements(readFileSync(join(dir, name, 'migration.sql'), 'utf8'));
    await prisma.$transaction(
      async (tx) => {
        for (const statement of statements) {
          await tx.$executeRawUnsafe(statement);
        }
        await tx.$executeRawUnsafe('INSERT INTO "_app_migrations" ("name") VALUES ($1)', name);
      },
      { timeout: 60_000 },
    );
  }
  return pending;
}
