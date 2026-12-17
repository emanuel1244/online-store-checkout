import { Delivery, Order } from '../../domain/entities/delivery';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import { TransactionRepository } from '../../domain/ports/transaction-repository.port';
import { AsyncResult, err, ok } from '../../shared/result';

export class GetOrderUseCase {
  constructor(private readonly transactions: TransactionRepository) {}

  async execute(id: string): AsyncResult<Order, DomainError> {
    const order = await this.transactions.findOrderById(id);
    return order ? ok(order) : err(Errors.orderNotFound());
  }
}

export class GetDeliveryUseCase {
  constructor(private readonly transactions: TransactionRepository) {}

  async execute(id: string): AsyncResult<Delivery, DomainError> {
    const delivery = await this.transactions.findDeliveryById(id);
    return delivery ? ok(delivery) : err(Errors.deliveryNotFound());
  }
}
