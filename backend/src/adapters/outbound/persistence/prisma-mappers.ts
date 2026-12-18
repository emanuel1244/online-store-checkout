import { Prisma } from '@prisma/client';
import { Transaction } from '../../../domain/entities/transaction';

export const transactionInclude = {
  customer: { select: { email: true } },
  product: { select: { name: true } },
  order: { select: { id: true, delivery: { select: { id: true } } } },
} satisfies Prisma.TransactionInclude;

export type TransactionRow = Prisma.TransactionGetPayload<{ include: typeof transactionInclude }>;

export const toTransaction = (row: TransactionRow): Transaction => ({
  id: row.id,
  reference: row.reference,
  customerId: row.customerId,
  customerEmail: row.customer.email,
  productId: row.productId,
  productName: row.product.name,
  quantity: row.quantity,
  amountInCents: row.amountInCents,
  baseFeeInCents: row.baseFeeInCents,
  shippingCostInCents: row.shippingCostInCents,
  totalAmountInCents: row.totalAmountInCents,
  currency: row.currency,
  status: row.status,
  statusMessage: row.statusMessage,
  providerTransactionId: row.providerTransactionId,
  paymentRequestedAt: row.paymentRequestedAt,
  expiresAt: row.expiresAt,
  orderId: row.order?.id ?? null,
  deliveryId: row.order?.delivery?.id ?? null,
  createdAt: row.createdAt,
});

export const isUniqueViolation = (error: unknown, field: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002' &&
  JSON.stringify(error.meta?.target ?? '').includes(field);
