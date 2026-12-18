import { Customer, NewCustomer } from '../../domain/entities/customer';
import { DomainError, Errors } from '../../domain/errors/domain-error';
import { CustomerRepository } from '../../domain/ports/customer-repository.port';
import { AsyncResult, err, ok } from '../../shared/result';

export class GetCustomerUseCase {
  constructor(private readonly customers: CustomerRepository) {}

  async execute(id: string): AsyncResult<Customer, DomainError> {
    const customer = await this.customers.findById(id);
    return customer ? ok(customer) : err(Errors.customerNotFound());
  }
}

export class CreateCustomerUseCase {
  constructor(private readonly customers: CustomerRepository) {}

  execute(input: NewCustomer): Promise<Customer> {
    return this.customers.upsertByEmail({
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
    });
  }
}
