import { env } from '../config/env';
import { AcceptanceTokens, ApiErrorShape, DeliveryInfo, Product, Transaction } from './types';

const FRIENDLY_MESSAGES: Record<string, string> = {
  NETWORK_ERROR: 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  INSUFFICIENT_STOCK: 'Ya no hay unidades suficientes de este producto.',
  PRODUCT_NOT_FOUND: 'El producto ya no está disponible.',
  TRANSACTION_NOT_FOUND: 'No encontramos la transacción.',
  TRANSACTION_NOT_PAYABLE: 'Esta compra ya tiene un pago en curso o vencido.',
  PAYMENT_PROVIDER_UNAVAILABLE: 'La pasarela de pagos no responde en este momento. Inténtalo en unos minutos.',
  THROTTLED: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
};

export class ApiError extends Error implements ApiErrorShape {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  toJSON(): ApiErrorShape {
    return { status: this.status, code: this.code, message: this.message };
  }
}

export const toApiErrorShape = (error: unknown): ApiErrorShape =>
  error instanceof ApiError
    ? error.toJSON()
    : { status: 0, code: 'UNEXPECTED', message: 'Ocurrió un error inesperado. Inténtalo de nuevo.' };

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${env.apiUrl}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', FRIENDLY_MESSAGES.NETWORK_ERROR);
  }
  const body = (await response.json().catch(() => null)) as { error?: string; message?: string | string[] } | null;
  if (!response.ok) {
    const code = response.status === 429 ? 'THROTTLED' : (body?.error ?? 'HTTP_ERROR');
    const serverMessage = Array.isArray(body?.message) ? body?.message[0] : body?.message;
    throw new ApiError(response.status, code, FRIENDLY_MESSAGES[code] ?? serverMessage ?? 'No pudimos completar la solicitud.');
  }
  return body as T;
}

const post = <T>(path: string, payload: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(payload), headers });

export const api = {
  listProducts: () => request<Product[]>('/products'),
  createCustomer: (delivery: DeliveryInfo) =>
    post<{ id: string }>('/customers', { fullName: delivery.fullName, email: delivery.email, phone: delivery.phone }),
  createTransaction: (input: { productId: string; customerId: string; quantity: number; delivery: DeliveryInfo }, idempotencyKey: string) =>
    post<Transaction>(
      '/transactions',
      {
        productId: input.productId,
        customerId: input.customerId,
        quantity: input.quantity,
        shipping: {
          recipientName: input.delivery.fullName,
          address: input.delivery.address,
          city: input.delivery.city,
          department: input.delivery.department,
          phone: input.delivery.phone,
          ...(input.delivery.postalCode ? { postalCode: input.delivery.postalCode } : {}),
        },
      },
      { 'Idempotency-Key': idempotencyKey },
    ),
  acceptanceTokens: () => request<AcceptanceTokens>('/payments/acceptance-tokens'),
  pay: (input: { reference: string; cardToken: string; installments: number; acceptanceToken: string; personalDataAuthToken: string }) =>
    post<Transaction>('/payments', input),
  paymentStatus: (reference: string) => request<Transaction>(`/payments/${encodeURIComponent(reference)}`),
};
