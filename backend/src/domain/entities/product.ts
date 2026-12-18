import { DomainError, Errors } from '../errors/domain-error';
import { Result, err, ok } from '../../shared/result';

export interface Product {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly priceInCents: number;
  readonly imageUrl: string;
  readonly active: boolean;
  readonly availableStock: number;
}

export const ensureSellable = (product: Product): Result<Product, DomainError> =>
  product.active ? ok(product) : err(Errors.productInactive());

export const ensureStock = (product: Product, quantity: number): Result<Product, DomainError> =>
  product.availableStock >= quantity ? ok(product) : err(Errors.insufficientStock());
