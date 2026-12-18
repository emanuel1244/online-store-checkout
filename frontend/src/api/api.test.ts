import { ApiError, api, request, toApiErrorShape } from './client';
import { tokenizeCard } from './card-tokenizer';
import { delivery, is, mockFetch } from '../../test/helpers';

describe('api client', () => {
  it('returns JSON bodies and sends JSON headers', async () => {
    const fetchMock = mockFetch([{ match: is('GET', '/api/products'), body: [{ id: 'p1' }] }]);
    expect(await api.listProducts()).toEqual([{ id: 'p1' }]);
    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
  });

  it('turns server errors into friendly ApiErrors', async () => {
    mockFetch([
      { match: is('GET', '/first'), status: 404, body: { error: 'TRANSACTION_NOT_FOUND', message: 'x' } },
      { match: is('GET', '/second'), status: 400, body: { error: 'Bad Request', message: ['quantity must not be greater than 5'] } },
      { match: is('GET', '/third'), status: 500, body: null },
    ]);
    await expect(request('/first')).rejects.toMatchObject({ status: 404, code: 'TRANSACTION_NOT_FOUND', message: 'No encontramos la transacción.' });
    await expect(request('/second')).rejects.toMatchObject({ message: 'quantity must not be greater than 5' });
    await expect(request('/third')).rejects.toMatchObject({ code: 'HTTP_ERROR', message: 'No pudimos completar la solicitud.' });
  });

  it('serializes errors for Redux', () => {
    expect(toApiErrorShape(new ApiError(409, 'X', 'msg'))).toEqual({ status: 409, code: 'X', message: 'msg' });
    expect(toApiErrorShape(new Error('boom'))).toMatchObject({ code: 'UNEXPECTED' });
  });

  it('includes the postal code only when present', async () => {
    const fetchMock = mockFetch([{ match: is('POST', '/api/transactions'), status: 201, body: {} }]);
    await api.createTransaction({ productId: 'p', customerId: 'c', quantity: 1, delivery: { ...delivery, postalCode: '050021' } }, 'key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).shipping.postalCode).toBe('050021');
  });
});

describe('tokenizeCard', () => {
  const input = { number: '4242424242424242', cvc: '123', expMonth: '12', expYear: '29', holder: 'Ana' };

  it('rejects when the provider answers without a token', async () => {
    mockFetch([{ match: is('POST', 'tokens/cards'), status: 201, body: { data: {} } }]);
    await expect(tokenizeCard(input)).rejects.toMatchObject({ code: 'CARD_REJECTED' });
  });

  it('handles a non-JSON response', async () => {
    (globalThis.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('html'); } });
    await expect(tokenizeCard(input)).rejects.toMatchObject({ status: 502 });
  });
});
