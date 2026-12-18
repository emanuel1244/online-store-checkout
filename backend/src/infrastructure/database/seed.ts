import { PrismaClient } from '@prisma/client';

/** Demo catalogue. Prices are COP in cents. Images are served by the frontend (optimized WebP). */
export const seedProducts = [
  {
    id: '6f1d2c3a-1b2c-4d5e-8f90-1a2b3c4d5e01',
    name: 'Audífonos inalámbricos ANC',
    description:
      'Audífonos over-ear con cancelación activa de ruido, 30 horas de batería, carga rápida USB-C y conexión Bluetooth 5.3 multipunto.',
    priceInCents: 28_990_000,
    imageUrl: '/images/products/headphones.webp',
    stock: 10,
  },
  {
    id: '6f1d2c3a-1b2c-4d5e-8f90-1a2b3c4d5e02',
    name: 'Reloj inteligente deportivo',
    description:
      'Pantalla AMOLED de 1,4", GPS integrado, monitoreo de frecuencia cardiaca y sueño, resistente al agua 5 ATM y 10 días de autonomía.',
    priceInCents: 45_990_000,
    imageUrl: '/images/products/smartwatch.webp',
    stock: 6,
  },
  {
    id: '6f1d2c3a-1b2c-4d5e-8f90-1a2b3c4d5e03',
    name: 'Teclado mecánico compacto',
    description:
      'Formato 75 %, switches lineales intercambiables en caliente, retroiluminación RGB y conexión inalámbrica 2,4 GHz, Bluetooth o cable.',
    priceInCents: 21_990_000,
    imageUrl: '/images/products/keyboard.webp',
    stock: 3,
  },
] as const;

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
