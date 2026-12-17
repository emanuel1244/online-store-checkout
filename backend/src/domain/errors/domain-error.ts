export type DomainErrorCode =
  | 'VALIDATION_ERROR'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_INACTIVE'
  | 'INSUFFICIENT_STOCK'
  | 'CUSTOMER_NOT_FOUND'
  | 'TRANSACTION_NOT_FOUND'
  | 'TRANSACTION_NOT_PAYABLE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'ORDER_NOT_FOUND'
  | 'DELIVERY_NOT_FOUND'
  | 'INVALID_EVENT_SIGNATURE'
  | 'EVENT_MISMATCH'
  | 'PAYMENT_REJECTED_BY_PROVIDER'
  | 'PAYMENT_PROVIDER_UNAVAILABLE';

export interface DomainError {
  readonly code: DomainErrorCode;
  readonly message: string;
}

export const domainError = (code: DomainErrorCode, message: string): DomainError => ({
  code,
  message,
});

export const Errors = {
  validation: (message: string) => domainError('VALIDATION_ERROR', message),
  productNotFound: () => domainError('PRODUCT_NOT_FOUND', 'Product not found'),
  productInactive: () => domainError('PRODUCT_INACTIVE', 'Product is not available for sale'),
  insufficientStock: () =>
    domainError('INSUFFICIENT_STOCK', 'Not enough units available for this product'),
  customerNotFound: () => domainError('CUSTOMER_NOT_FOUND', 'Customer not found'),
  transactionNotFound: () => domainError('TRANSACTION_NOT_FOUND', 'Transaction not found'),
  transactionNotPayable: (reason: string) => domainError('TRANSACTION_NOT_PAYABLE', reason),
  idempotencyConflict: () =>
    domainError(
      'IDEMPOTENCY_CONFLICT',
      'The idempotency key was already used with a different request',
    ),
  orderNotFound: () => domainError('ORDER_NOT_FOUND', 'Order not found'),
  deliveryNotFound: () => domainError('DELIVERY_NOT_FOUND', 'Delivery not found'),
  invalidEventSignature: () =>
    domainError('INVALID_EVENT_SIGNATURE', 'Event signature could not be verified'),
  eventMismatch: (message: string) => domainError('EVENT_MISMATCH', message),
  paymentRejectedByProvider: (message: string) =>
    domainError('PAYMENT_REJECTED_BY_PROVIDER', message),
  paymentProviderUnavailable: () =>
    domainError('PAYMENT_PROVIDER_UNAVAILABLE', 'Payment provider is temporarily unavailable'),
} as const;
