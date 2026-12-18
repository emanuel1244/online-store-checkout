import { Customer, NewCustomer } from '../entities/customer';

export const CUSTOMER_REPOSITORY = Symbol('CUSTOMER_REPOSITORY');

export interface CustomerRepository {
  /** Creates the customer or updates name/phone when the email already exists. */
  upsertByEmail(customer: NewCustomer): Promise<Customer>;
  findById(id: string): Promise<Customer | null>;
}
