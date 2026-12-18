import { PrismaClient } from '@prisma/client';
import { Customer, NewCustomer } from '../../../domain/entities/customer';
import { CustomerRepository } from '../../../domain/ports/customer-repository.port';

const select = { id: true, fullName: true, email: true, phone: true } as const;

export class PrismaCustomerRepository implements CustomerRepository {
  constructor(private readonly prisma: PrismaClient) {}

  upsertByEmail(customer: NewCustomer): Promise<Customer> {
    return this.prisma.customer.upsert({
      where: { email: customer.email },
      create: customer,
      update: { fullName: customer.fullName, phone: customer.phone },
      select,
    });
  }

  findById(id: string): Promise<Customer | null> {
    return this.prisma.customer.findUnique({ where: { id }, select });
  }
}
