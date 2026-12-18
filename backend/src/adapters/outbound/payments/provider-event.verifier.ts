import { createHash, timingSafeEqual } from 'node:crypto';
import { DomainError, Errors } from '../../../domain/errors/domain-error';
import {
  PaymentEventVerifier,
  VerifiedPaymentEvent,
} from '../../../domain/ports/payment-event-verifier.port';
import { fromProviderStatus } from '../../../domain/value-objects/transaction-status';
import { Result, err, ok } from '../../../shared/result';

interface ProviderEvent {
  event?: unknown;
  data?: { transaction?: Record<string, unknown> };
  signature?: { properties?: unknown; checksum?: unknown };
  timestamp?: unknown;
}

export const UNSUPPORTED_EVENT = 'Unsupported event type';

const valueAt = (source: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (current, key) => (current && typeof current === 'object' ? (current as Record<string, unknown>)[key] : undefined),
    source,
  );

interface SignatureParts {
  properties: string[];
  checksum: string;
  timestamp: number;
}

/** Returns the signature parts only when they are well formed; the header checksum wins over the body. */
const readSignature = (event: ProviderEvent, checksumHeader: string | undefined): SignatureParts | null => {
  const properties = event.signature?.properties;
  const checksum = checksumHeader ?? event.signature?.checksum;
  const validProperties = Array.isArray(properties) && properties.every((p) => typeof p === 'string');
  return validProperties && typeof checksum === 'string' && typeof event.timestamp === 'number'
    ? { properties: properties as string[], checksum, timestamp: event.timestamp }
    : null;
};

const sameHex = (a: string, b: string): boolean => {
  const left = Buffer.from(a.toLowerCase());
  const right = Buffer.from(b.toLowerCase());
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Verifies provider notifications: SHA-256 of the values listed in signature.properties
 * (read from `data`), followed by the timestamp and the events secret.
 * The property list is taken from each event, as the provider documentation requires.
 */
export class ProviderEventVerifier implements PaymentEventVerifier {
  constructor(private readonly eventsSecret: string) {}

  verify(body: unknown, checksumHeader: string | undefined): Result<VerifiedPaymentEvent, DomainError> {
    const event = (body ?? {}) as ProviderEvent;
    const signature = readSignature(event, checksumHeader);
    if (!signature) {
      return err(Errors.invalidEventSignature());
    }
    const concatenated =
      signature.properties.map((path) => String(valueAt(event.data, path) ?? '')).join('') +
      String(signature.timestamp) +
      this.eventsSecret;
    const expected = createHash('sha256').update(concatenated).digest('hex');
    if (!sameHex(expected, signature.checksum)) {
      return err(Errors.invalidEventSignature());
    }

    const tx = event.data?.transaction;
    if (event.event !== 'transaction.updated' || !tx) {
      return err(Errors.validation(UNSUPPORTED_EVENT));
    }
    return ok({
      eventKey: `webhook:${expected}`,
      providerTransactionId: String(tx.id),
      reference: String(tx.reference),
      status: fromProviderStatus(String(tx.status)),
      statusMessage: typeof tx.status_message === 'string' ? tx.status_message : null,
      amountInCents: Number(tx.amount_in_cents),
    });
  }
}
