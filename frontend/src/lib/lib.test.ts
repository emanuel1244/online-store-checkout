import { detectBrand, expectedCvcLength, formatCardNumber, formatExpiry, isExpiryValid, parseExpiry, passesLuhn } from './card';
import { formatCop } from './format';
import { hasErrors, validateCard, validateDelivery } from './validation';

const NOW = new Date(2026, 11, 17);

describe('card utilities', () => {
  it.each([
    ['4242 4242 4242 4242', 'VISA'],
    ['5555555555554444', 'MASTERCARD'],
    ['2223003122003222', 'MASTERCARD'],
    ['378282246310005', 'AMEX'],
    ['6011111111111117', 'UNKNOWN'],
  ])('detects the brand of %s', (number, brand) => expect(detectBrand(number)).toBe(brand));

  it('validates with Luhn', () => {
    expect(passesLuhn('4242424242424242')).toBe(true);
    expect(passesLuhn('4242424242424241')).toBe(false);
    expect(passesLuhn('')).toBe(false);
  });

  it('formats numbers and expiry while typing', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(formatCardNumber('378282246310005')).toBe('3782 822463 10005');
    expect(formatExpiry('1229')).toBe('12/29');
    expect(formatExpiry('1')).toBe('1');
    expect(parseExpiry('12/29')).toEqual({ month: '12', year: '29' });
    expect(parseExpiry('1229')).toBeNull();
    expect(expectedCvcLength('3782')).toBe(4);
  });

  it('accepts only future expiry dates within 20 years', () => {
    expect(isExpiryValid('12/26', NOW)).toBe(true);
    expect(isExpiryValid('11/26', NOW)).toBe(false);
    expect(isExpiryValid('13/27', NOW)).toBe(false);
    expect(isExpiryValid('01/50', NOW)).toBe(false);
    expect(isExpiryValid('bad', NOW)).toBe(false);
    expect(isExpiryValid('12/99')).toBe(false);
  });
});

describe('form validation', () => {
  const card = { number: '4242 4242 4242 4242', expiry: '12/29', cvc: '123', holder: 'Ana Gómez' };

  it('accepts a valid card', () => expect(hasErrors(validateCard(card, NOW))).toBe(false));

  it('reports each invalid card field', () => {
    expect(validateCard({ number: '', expiry: '', cvc: '', holder: '' }, NOW)).toEqual({
      number: expect.any(String),
      expiry: expect.any(String),
      cvc: expect.any(String),
      holder: expect.any(String),
    });
    expect(validateCard({ ...card, number: '4242 4242 4242 4241' }, NOW).number).toMatch('no es válido');
    expect(validateCard({ ...card, number: '6011111111111117' }, NOW).number).toMatch('Aceptamos');
    expect(validateCard({ ...card, expiry: '01/20' }, NOW).expiry).toMatch('vencida');
    expect(validateCard({ ...card, cvc: '12' }, NOW).cvc).toMatch('3 dígitos');
    expect(validateCard({ ...card, holder: 'A1' }, NOW).holder).toMatch('letras');
  });

  const delivery = {
    fullName: 'Ana Gómez',
    email: 'ana@example.com',
    phone: '3001234567',
    address: 'Calle 10 # 43-12',
    city: 'Medellín',
    department: 'Antioquia',
    postalCode: '050021',
  };

  it('accepts valid delivery data', () => expect(validateDelivery(delivery)).toEqual({}));

  it('reports each invalid delivery field', () => {
    expect(Object.keys(validateDelivery({ fullName: '', email: '', phone: '', address: '', city: '', department: '', postalCode: '1' }))).toEqual([
      'fullName', 'email', 'phone', 'address', 'city', 'department', 'postalCode',
    ]);
    expect(
      validateDelivery({ ...delivery, fullName: 'Ana<1>', email: 'ana@', phone: '30a', address: '<script>x', city: '<b>' }),
    ).toEqual({
      fullName: expect.any(String),
      email: expect.any(String),
      phone: expect.any(String),
      address: expect.stringContaining('caracteres'),
      city: expect.stringContaining('caracteres'),
    });
  });
});

describe('formatCop', () => {
  it('formats integer cents as Colombian pesos', () => expect(formatCop(30_490_000)).toBe('$ 304.900'));
});
