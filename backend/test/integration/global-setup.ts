import { execSync } from 'node:child_process';
import { TEST_DATABASE_URL } from './database';

/** Applies the real migrations to the test database before the integration suite. */
export default function globalSetup(): void {
  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'ignore',
  });
}
