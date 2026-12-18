import { createHash } from 'node:crypto';
import { ProviderEventVerifier } from '../../../src/adapters/outbound/payments/provider-event.verifier';
import { ProviderPaymentGateway, integritySignature } from '../../../src/adapters/outbound/payments/provider-payment.gateway';

const config = {
  apiUrl: 'https://sandbox.example/v1',
  publicKey: 'pub_test_abc',
  privateKey: 'prv_test_abc',
  eventsSecret: 'test_events_abc',
  integritySecret: 'test_integrity_abc',
};

const response = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

const txBody = { id: 'prov-1', reference: 'REF-1', status: 'APPROVED', status_message: null, amount_in_cents: 1000 };

const gatewayWith = (...responses: Array<Response | Error>) => {
  const fetchFn = jest.fn();
  responses.forEach((r) => (r instanceof Error ? fetchFn.mockRejectedValueOnce(r) : fetchFn.mockResolvedValueOnce(r)));
  return { gateway: new ProviderPaymentGateway(config, fetchFn as unknown as typeof fetch), fetchFn };
};

const payment = {
  reference: 'REF-1',
  amountInCents: 1000,
  currency: 'COP',
  customerEmail: 'ana@example.com',
  cardToken: 'tok_test_1',
  installments: 1,
  acceptanceToken: 'acc',
  personalDataAuthToken: 'pda',
};

describe('integritySignature', () => {
  it('matches the documented example (reference + amount + currency + secret)', () => {
    expect(
      integritySignature('sk8-438k4-xmxm392-sn2m', 2490000, 'COP', 'prod_integrity_Z5mMke9x0k8gpErbDqwrJXMqsI6SFli6'),
    ).toBe('37c8407747e595535433ef8f6a811d853cd943046624a0ec04662b17bbf33bf5');
  });
});

describe('ProviderPaymentGateway', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));

  it('creates a card transaction signed with the integrity secret and the private key', async () => {
    const { gateway, fetchFn } = gatewayWith(response(201, { data: { ...txBody, status: 'PENDING' } }));
    const result = await gateway.createCardPayment(payment);

    expect(result).toEqual({
      success: true,
      value: { id: 'prov-1', reference: 'REF-1', status: 'PENDING', statusMessage: null, amountInCents: 1000 },
    });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://sandbox.example/v1/transactions');
    expect(init.headers.Authorization).toBe('Bearer prv_test_abc');
    expect(JSON.parse(init.body)).toEqual({
      acceptance_token: 'acc',
      accept_personal_auth: 'pda',
      amount_in_cents: 1000,
      currency: 'COP',
      signature: integritySignature('REF-1', 1000, 'COP', config.integritySecret),
      customer_email: 'ana@example.com',
      reference: 'REF-1',
      payment_method: { type: 'CARD', token: 'tok_test_1', installments: 1 },
    });
  });

  it('maps 4xx to a provider rejection with a readable message', async () => {
    const { gateway } = gatewayWith(
      response(422, { error: { type: 'INPUT_VALIDATION_ERROR', messages: { token: ['El token no es válido'] } } }),
      response(401, { error: { type: 'INVALID_ACCESS_TOKEN', reason: 'Bad key' } }),
      response(400, null),
    );
    expect(await gateway.createCardPayment(payment)).toEqual({
      success: false,
      error: { code: 'PAYMENT_REJECTED_BY_PROVIDER', message: 'token: El token no es válido' },
    });
    expect((await gateway.createCardPayment(payment)).success).toBe(false);
    const last = await gateway.createCardPayment(payment);
    expect(last).toEqual({
      success: false,
      error: expect.objectContaining({ message: 'Payment request rejected by provider' }),
    });
  });

  it('maps 5xx and network errors to unavailable (outcome unknown)', async () => {
    const { gateway } = gatewayWith(response(503, {}), new Error('ETIMEDOUT'));
    const unavailable = { success: false, error: expect.objectContaining({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' }) };
    expect(await gateway.createCardPayment(payment)).toEqual(unavailable);
    expect(await gateway.getTransaction('prov-1')).toEqual(unavailable);
  });

  it('reads a transaction by id', async () => {
    const { gateway, fetchFn } = gatewayWith(response(200, { data: { ...txBody, status: 'DECLINED', status_message: 'Fondos insuficientes' } }));
    expect(await gateway.getTransaction('prov/1')).toEqual({
      success: true,
      value: expect.objectContaining({ status: 'DECLINED', statusMessage: 'Fondos insuficientes' }),
    });
    expect(fetchFn.mock.calls[0][0]).toBe('https://sandbox.example/v1/transactions/prov%2F1');
  });

  it('returns acceptance contracts using the public key header', async () => {
    const { gateway, fetchFn } = gatewayWith(
      response(200, {
        data: {
          presigned_acceptance: { acceptance_token: 'a', permalink: 'https://terms' },
          presigned_personal_data_auth: { acceptance_token: 'b', permalink: 'https://data' },
        },
      }),
      response(500, {}),
    );
    expect(await gateway.getAcceptanceTokens()).toEqual({
      success: true,
      value: {
        acceptanceToken: 'a',
        acceptancePermalink: 'https://terms',
        personalDataAuthToken: 'b',
        personalDataAuthPermalink: 'https://data',
      },
    });
    expect(fetchFn.mock.calls[0][1].headers['x-merchant-public-key']).toBe('pub_test_abc');
    expect((await gateway.getAcceptanceTokens()).success).toBe(false);
  });
});

describe('ProviderEventVerifier', () => {
  const verifier = new ProviderEventVerifier(config.eventsSecret);
  const transaction = { id: 'prov-1', reference: 'REF-1', status: 'APPROVED', amount_in_cents: 1000 };
  const signed = (overrides: Record<string, unknown> = {}, data: Record<string, unknown> = { transaction }) => {
    const properties = ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'];
    const timestamp = 1_766_000_000;
    const checksum = createHash('sha256')
      .update(`prov-1APPROVED1000${timestamp}${config.eventsSecret}`)
      .digest('hex')
      .toUpperCase();
    return { event: 'transaction.updated', data, environment: 'test', signature: { properties, checksum }, timestamp, ...overrides };
  };

  it('accepts a correctly signed event (checksum in body or header, any case)', () => {
    const event = signed();
    const expected = {
      success: true,
      value: {
        eventKey: `webhook:${event.signature.checksum.toLowerCase()}`,
        providerTransactionId: 'prov-1',
        reference: 'REF-1',
        status: 'APPROVED',
        statusMessage: null,
        amountInCents: 1000,
      },
    };
    expect(verifier.verify(event, undefined)).toEqual(expected);
    expect(verifier.verify(event, event.signature.checksum.toLowerCase())).toEqual(expected);
  });

  it('rejects tampered data, wrong secrets and malformed signatures', () => {
    const tampered = signed({}, { transaction: { ...transaction, amount_in_cents: 1 } });
    const invalid = { success: false, error: expect.objectContaining({ code: 'INVALID_EVENT_SIGNATURE' }) };
    expect(verifier.verify(tampered, undefined)).toEqual(invalid);
    expect(new ProviderEventVerifier('other').verify(signed(), undefined)).toEqual(invalid);
    expect(verifier.verify(signed(), 'abc')).toEqual(invalid);
    expect(verifier.verify({ ...signed(), timestamp: 'x' }, undefined)).toEqual(invalid);
    expect(verifier.verify({ ...signed(), signature: { properties: [1], checksum: 'x' } }, undefined)).toEqual(invalid);
    expect(verifier.verify(null, undefined)).toEqual(invalid);
  });

  it('reports other event types as unsupported', () => {
    const otherEvent = signed({ event: 'nequi_token.updated' });
    expect(verifier.verify(otherEvent, undefined)).toEqual({
      success: false,
      error: expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    });
  });

  it('keeps provider status messages', () => {
    const data = { transaction: { ...transaction, status_message: 'Aprobada' } };
    const result = verifier.verify(signed({}, data), undefined);
    expect(result.success && result.value.statusMessage).toBe('Aprobada');
  });
});
