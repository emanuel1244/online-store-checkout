import { DomainError, Errors } from '../errors/domain-error';
import { Result, err, ok } from '../../shared/result';

export const MAX_UNITS_PER_PURCHASE = 5;

export const validateQuantity = (quantity: number): Result<number, DomainError> =>
  Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_UNITS_PER_PURCHASE
    ? ok(quantity)
    : err(Errors.validation(`Quantity must be an integer between 1 and ${MAX_UNITS_PER_PURCHASE}`));
