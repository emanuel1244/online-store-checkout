import { Customer, NewCustomer } from '../../domain/entities/customer';
import { CustomerRepository } from '../../domain/ports/customer-repository.port';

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
