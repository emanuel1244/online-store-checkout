import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DomainError, Errors } from '../../../domain/errors/domain-error';
import {
  AcceptanceTokens,
  CardPaymentRequest,
  PaymentGateway,
  ProviderTransaction,
} from '../../../domain/ports/payment-gateway.port';
import { fromProviderStatus } from '../../../domain/value-objects/transaction-status';
import { PaymentProviderConfig } from '../../../infrastructure/configuration/app-config';
import { Result, err, ok } from '../../../shared/result';

const REQUEST_TIMEOUT_MS = 10_000;

interface ProviderTransactionBody {
  id: string;
  reference: string;
  status: string;
  status_message?: string | null;
  amount_in_cents: number;
}

type HttpOutcome<T> =
  | { kind: 'ok'; body: T }
  | { kind: 'rejected'; message: string }
  | { kind: 'unavailable' };

export const integritySignature = (
  reference: string,
  amountInCents: number,
  currency: string,
  secret: string,
): string => createHash('sha256').update(`${reference}${amountInCents}${currency}${secret}`).digest('hex');

const toProviderTransaction = (body: ProviderTransactionBody): ProviderTransaction => ({
  id: body.id,
  reference: body.reference,
  status: fromProviderStatus(body.status),
  statusMessage: body.status_message ?? null,
  amountInCents: body.amount_in_cents,
});

/** Extracts a readable message from the provider's validation error body without echoing payloads. */
const rejectionMessage = (body: unknown): string => {
  const error = (body as { error?: { type?: string; messages?: Record<string, string[]>; reason?: string } })?.error;
  const firstField = error?.messages ? Object.entries(error.messages)[0] : undefined;
  if (firstField) {
    return `${firstField[0]}: ${firstField[1].join(', ')}`.slice(0, 250);
  }
  return (error?.reason ?? error?.type ?? 'Payment request rejected by provider').slice(0, 250);
};

/** Adapter for the payment provider REST API (Sandbox). Private key never leaves the backend. */
export class ProviderPaymentGateway implements PaymentGateway {
  private readonly logger = new Logger(ProviderPaymentGateway.name);

  constructor(
    private readonly config: PaymentProviderConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async getAcceptanceTokens(): Promise<Result<AcceptanceTokens, DomainError>> {
    const outcome = await this.request<{
      presigned_acceptance: { acceptance_token: string; permalink: string };
      presigned_personal_data_auth: { acceptance_token: string; permalink: string };
    }>('GET', '/merchants/info', { 'x-merchant-public-key': this.config.publicKey });
    if (outcome.kind !== 'ok') {
      return err(Errors.paymentProviderUnavailable());
    }
    const { presigned_acceptance: terms, presigned_personal_data_auth: data } = outcome.body;
    return ok({
      acceptanceToken: terms.acceptance_token,
      acceptancePermalink: terms.permalink,
      personalDataAuthToken: data.acceptance_token,
      personalDataAuthPermalink: data.permalink,
    });
  }

  async createCardPayment(request: CardPaymentRequest): Promise<Result<ProviderTransaction, DomainError>> {
    const outcome = await this.request<ProviderTransactionBody>(
      'POST',
      '/transactions',
      { Authorization: `Bearer ${this.config.privateKey}` },
      {
        acceptance_token: request.acceptanceToken,
        accept_personal_auth: request.personalDataAuthToken,
        amount_in_cents: request.amountInCents,
        currency: request.currency,
        signature: integritySignature(
          request.reference,
          request.amountInCents,
          request.currency,
          this.config.integritySecret,
        ),
        customer_email: request.customerEmail,
        reference: request.reference,
        payment_method: { type: 'CARD', token: request.cardToken, installments: request.installments },
      },
    );
    return this.toResult(outcome);
  }

  async getTransaction(providerTransactionId: string): Promise<Result<ProviderTransaction, DomainError>> {
    const outcome = await this.request<ProviderTransactionBody>(
      'GET',
      `/transactions/${encodeURIComponent(providerTransactionId)}`,
      { Authorization: `Bearer ${this.config.privateKey}` },
    );
    return this.toResult(outcome);
  }

  private toResult(outcome: HttpOutcome<ProviderTransactionBody>): Result<ProviderTransaction, DomainError> {
    if (outcome.kind === 'ok') {
      return ok(toProviderTransaction(outcome.body));
    }
    return outcome.kind === 'rejected'
      ? err(Errors.paymentRejectedByProvider(outcome.message))
      : err(Errors.paymentProviderUnavailable());
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<HttpOutcome<T>> {
    try {
      const response = await this.fetchFn(`${this.config.apiUrl}${path}`, {
        method,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const json: unknown = await response.json().catch(() => null);
      if (response.ok) {
        return { kind: 'ok', body: (json as { data: T }).data };
      }
      this.logger.warn(`Provider ${method} ${path.split('/')[1]} answered ${response.status}`);
      // 4xx: the provider refused the request, so nothing was charged. 5xx: outcome unknown.
      return response.status < 500 ? { kind: 'rejected', message: rejectionMessage(json) } : { kind: 'unavailable' };
    } catch (error) {
      this.logger.warn(`Provider ${method} ${path.split('/')[1]} failed: ${(error as Error).name}`);
      return { kind: 'unavailable' };
    }
  }
}
