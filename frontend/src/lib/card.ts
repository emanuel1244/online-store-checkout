import { CardSummary } from '../api/types';

export const digitsOnly = (value: string): string => value.replace(/\D/g, '');

export const detectBrand = (number: string): CardSummary['brand'] => {
  const digits = digitsOnly(number);
  if (/^4/.test(digits)) return 'VISA';
  if (/^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/.test(digits)) return 'MASTERCARD';
  if (/^3[47]/.test(digits)) return 'AMEX';
  return 'UNKNOWN';
};

export const passesLuhn = (number: string): boolean => {
  const digits = digitsOnly(number);
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return digits.length > 0 && sum % 10 === 0;
};

/** Groups digits in blocks of 4 (AMEX: 4-6-5) while typing. */
export const formatCardNumber = (value: string): string => {
  const digits = digitsOnly(value).slice(0, 19);
  if (detectBrand(digits) === 'AMEX') {
    return [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10, 15)].filter(Boolean).join(' ');
  }
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
};

export const formatExpiry = (value: string): string => {
  const digits = digitsOnly(value).slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
};

export const parseExpiry = (value: string): { month: string; year: string } | null => {
  const match = /^(\d{2})\/(\d{2})$/.exec(value);
  return match ? { month: match[1], year: match[2] } : null;
};

export const isExpiryValid = (value: string, now: Date = new Date()): boolean => {
  const parsed = parseExpiry(value);
  if (!parsed) return false;
  const month = Number(parsed.month);
  const year = 2000 + Number(parsed.year);
  if (month < 1 || month > 12) return false;
  const endOfMonth = new Date(year, month, 0, 23, 59, 59);
  const maxDate = new Date(now.getFullYear() + 20, now.getMonth(), 1);
  return endOfMonth >= now && endOfMonth <= maxDate;
};

export const expectedCvcLength = (number: string): number => (detectBrand(number) === 'AMEX' ? 4 : 3);
