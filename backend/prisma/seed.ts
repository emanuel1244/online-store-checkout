import { PrismaClient } from '@prisma/client';
import { seed } from '../src/infrastructure/database/seed';

export { seed };

if (require.main === module) {
  const prisma = new PrismaClient();
  seed(prisma)
    .then((count) => console.log(`Seed completed: ${count} products`))
    .catch((error: unknown) => {
      console.error('Seed failed', error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
