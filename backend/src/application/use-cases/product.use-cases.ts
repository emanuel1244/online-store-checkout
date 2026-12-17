import { Product } from '../../domain/entities/product';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import { ProductRepository } from '../../domain/ports/product-repository.port';
import { AsyncResult, err, ok } from '../../shared/result';

export interface InventoryView {
  readonly productId: string;
  readonly availableStock: number;
}

export class ListProductsUseCase {
  constructor(private readonly products: ProductRepository) {}

  execute(): Promise<Product[]> {
    return this.products.findAllActive();
  }
}

export class GetProductUseCase {
  constructor(private readonly products: ProductRepository) {}

  async execute(id: string): AsyncResult<Product, DomainError> {
    const product = await this.products.findById(id);
    return product ? ok(product) : err(Errors.productNotFound());
  }
}

export class GetProductInventoryUseCase {
  constructor(private readonly products: ProductRepository) {}

  async execute(id: string): AsyncResult<InventoryView, DomainError> {
    const product = await this.products.findById(id);
    return product
      ? ok({ productId: product.id, availableStock: product.availableStock })
      : err(Errors.productNotFound());
  }
}
