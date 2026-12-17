import { PrismaClient } from '@prisma/client';
import { Product } from '../../../domain/entities/product';
import { ProductRepository } from '../../../domain/ports/product-repository.port';

type ProductRow = Awaited<ReturnType<PrismaClient['product']['findFirstOrThrow']>> & {
  inventory: { availableStock: number } | null;
};

const toProduct = (row: ProductRow): Product => ({
  id: row.id,
  name: row.name,
  description: row.description,
  priceInCents: row.priceInCents,
  imageUrl: row.imageUrl,
  active: row.active,
  availableStock: row.inventory?.availableStock ?? 0,
});

const withStock = { inventory: { select: { availableStock: true } } } as const;

export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findAllActive(): Promise<Product[]> {
    const rows = await this.prisma.product.findMany({
      where: { active: true },
      include: withStock,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toProduct);
  }

  async findById(id: string): Promise<Product | null> {
    const row = await this.prisma.product.findUnique({ where: { id }, include: withStock });
    return row ? toProduct(row) : null;
  }
}
