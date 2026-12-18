import { env } from '../config/env';
import { ApiError } from './client';

export interface CardInput {
  number: string;
  cvc: string;
  expMonth: string;
  expYear: string;
  holder: string;
}

/**
 * Sends the card directly from the browser to the payment provider with the PUBLIC key
 * and returns a single-use token. Card data never reaches our backend, Redux or storage.
 */
export async function tokenizeCard(card: CardInput): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${env.paymentApiUrl}/tokens/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.paymentPublicKey}` },
      body: JSON.stringify({
        number: card.number,
        cvc: card.cvc,
        exp_month: card.expMonth,
        exp_year: card.expYear,
        card_holder: card.holder,
      }),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'No pudimos validar la tarjeta. Revisa tu conexión.');
  }
  const body = (await response.json().catch(() => null)) as { data?: { id?: string } } | null;
  if (!response.ok || !body?.data?.id) {
    throw new ApiError(response.status, 'CARD_REJECTED', 'La pasarela no aceptó los datos de la tarjeta. Revísalos e inténtalo de nuevo.');
  }
  return body.data.id;
}
