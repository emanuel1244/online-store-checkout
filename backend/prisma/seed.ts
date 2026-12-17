import { PrismaClient } from '@prisma/client';
import { seedProducts } from './seed-data';

/**
 * Idempotent seed: creates the catalogue if missing and never overwrites live stock,
 * so it is safe to run on every deployment.
 */
export async function seed(prisma: PrismaClient): Promise<number> {
  for (const { stock, ...product } of seedProducts) {
    await prisma.product.upsert({
      where: { id: product.id },
      create: { ...product, inventory: { create: { availableStock: stock } } },
      update: {
        name: product.name,
        description: product.description,
        priceInCents: product.priceInCents,
        imageUrl: product.imageUrl,
      },
    });
  }
  return seedProducts.length;
}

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
