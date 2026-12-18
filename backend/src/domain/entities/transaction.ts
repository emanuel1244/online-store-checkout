import { DomainError, Errors } from '../errors/domain-error';
import { TransactionStatus } from '../value-objects/transaction-status';
import { Result, err, ok } from '../../shared/result';

export interface PriceBreakdown {
  readonly amountInCents: number;
  readonly baseFeeInCents: number;
  readonly shippingCostInCents: number;
  readonly totalAmountInCents: number;
}

export interface Transaction extends PriceBreakdown {
  readonly id: string;
  readonly reference: string;
  readonly customerId: string;
  readonly customerEmail: string;
  readonly productId: string;
  readonly productName: string;
  readonly quantity: number;
  readonly currency: string;
  readonly status: TransactionStatus;
  readonly statusMessage: string | null;
  readonly providerTransactionId: string | null;
  readonly paymentRequestedAt: Date | null;
  readonly expiresAt: Date;
  readonly orderId: string | null;
  readonly deliveryId: string | null;
  readonly createdAt: Date;
}

/** The final price is always computed on the server: product price x quantity + base fee + shipping. */
export const calculatePrice = (
  unitPriceInCents: number,
  quantity: number,
  baseFeeInCents: number,
  shippingCostInCents: number,
): PriceBreakdown => {
  const amountInCents = unitPriceInCents * quantity;
  return {
    amountInCents,
    baseFeeInCents,
    shippingCostInCents,
    totalAmountInCents: amountInCents + baseFeeInCents + shippingCostInCents,
  };
};

export const ensurePayable = (
  transaction: Transaction,
  now: Date,
): Result<Transaction, DomainError> => {
  if (transaction.status !== 'PENDING') {
    return err(Errors.transactionNotPayable(`Transaction is already ${transaction.status}`));
  }
  if (transaction.paymentRequestedAt !== null) {
    return err(Errors.transactionNotPayable('A payment was already requested for this transaction'));
  }
  if (transaction.expiresAt.getTime() <= now.getTime()) {
    return err(Errors.transactionNotPayable('Transaction has expired'));
  }
  return ok(transaction);
};
