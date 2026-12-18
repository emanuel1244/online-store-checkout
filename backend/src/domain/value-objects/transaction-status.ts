export const TRANSACTION_STATUSES = [
  'PENDING',
  'APPROVED',
  'DECLINED',
  'VOIDED',
  'ERROR',
  'EXPIRED',
] as const;

export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];
export type FinalTransactionStatus = Exclude<TransactionStatus, 'PENDING'>;

export const isFinalStatus = (status: TransactionStatus): status is FinalTransactionStatus =>
  status !== 'PENDING';

/** Maps a status reported by the payment provider to a domain status. Unknown values stay PENDING. */
export const fromProviderStatus = (providerStatus: string): TransactionStatus => {
  const normalized = providerStatus.toUpperCase();
  const known: readonly TransactionStatus[] = ['PENDING', 'APPROVED', 'DECLINED', 'VOIDED', 'ERROR'];
  return known.includes(normalized as TransactionStatus)
    ? (normalized as TransactionStatus)
    : 'PENDING';
};

/** Only an approved payment consumes the reserved stock; every other final status releases it. */
export const consumesStock = (status: FinalTransactionStatus): boolean => status === 'APPROVED';
