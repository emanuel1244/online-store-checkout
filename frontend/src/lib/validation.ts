import { DeliveryInfo } from '../api/types';
import { detectBrand, digitsOnly, expectedCvcLength, isExpiryValid, passesLuhn } from './card';

export interface CardForm {
  number: string;
  expiry: string;
  cvc: string;
  holder: string;
}

export type Errors<T> = Partial<Record<keyof T, string>>;

const NAME = /^[\p{L} .'-]{3,120}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\d{7,15}$/;
const SAFE_TEXT = /^[^<>]+$/;

export const COLOMBIAN_DEPARTMENTS = [
  'Amazonas', 'Antioquia', 'Arauca', 'Atlántico', 'Bogotá D.C.', 'Bolívar', 'Boyacá', 'Caldas', 'Caquetá',
  'Casanare', 'Cauca', 'Cesar', 'Chocó', 'Córdoba', 'Cundinamarca', 'Guainía', 'Guaviare', 'Huila',
  'La Guajira', 'Magdalena', 'Meta', 'Nariño', 'Norte de Santander', 'Putumayo', 'Quindío', 'Risaralda',
  'San Andrés y Providencia', 'Santander', 'Sucre', 'Tolima', 'Valle del Cauca', 'Vaupés', 'Vichada',
] as const;

export const validateCard = (card: CardForm, now: Date = new Date()): Errors<CardForm> => {
  const errors: Errors<CardForm> = {};
  const digits = digitsOnly(card.number);
  if (!digits) errors.number = 'Ingresa el número de la tarjeta.';
  else if (digits.length < 13 || digits.length > 19 || !passesLuhn(digits)) errors.number = 'El número de tarjeta no es válido.';
  else if (detectBrand(digits) === 'UNKNOWN') errors.number = 'Aceptamos tarjetas Visa, Mastercard y American Express.';

  if (!card.expiry) errors.expiry = 'Ingresa la fecha de vencimiento.';
  else if (!isExpiryValid(card.expiry, now)) errors.expiry = 'Fecha inválida o vencida (MM/AA).';

  const cvcLength = expectedCvcLength(digits);
  if (!card.cvc) errors.cvc = 'Ingresa el código de seguridad.';
  else if (!new RegExp(`^\\d{${cvcLength}}$`).test(card.cvc)) errors.cvc = `Debe tener ${cvcLength} dígitos.`;

  if (!card.holder.trim()) errors.holder = 'Ingresa el nombre como aparece en la tarjeta.';
  else if (!NAME.test(card.holder.trim())) errors.holder = 'Usa solo letras y espacios (mínimo 3).';
  return errors;
};

export const validateDelivery = (delivery: DeliveryInfo): Errors<DeliveryInfo> => {
  const errors: Errors<DeliveryInfo> = {};
  const value = (key: keyof DeliveryInfo) => delivery[key].trim();

  if (!value('fullName')) errors.fullName = 'Ingresa el nombre de quien recibe.';
  else if (!NAME.test(value('fullName'))) errors.fullName = 'Usa solo letras y espacios (mínimo 3).';

  if (!value('email')) errors.email = 'Ingresa tu correo electrónico.';
  else if (!EMAIL.test(value('email'))) errors.email = 'El correo no es válido.';

  if (!value('phone')) errors.phone = 'Ingresa un teléfono de contacto.';
  else if (!PHONE.test(digitsOnly(value('phone'))) || /[^\d\s+()-]/.test(value('phone'))) errors.phone = 'El teléfono debe tener entre 7 y 15 dígitos.';

  if (value('address').length < 5) errors.address = 'Ingresa la dirección completa.';
  else if (!SAFE_TEXT.test(value('address'))) errors.address = 'La dirección contiene caracteres no permitidos.';

  if (value('city').length < 2) errors.city = 'Ingresa la ciudad.';
  else if (!SAFE_TEXT.test(value('city'))) errors.city = 'La ciudad contiene caracteres no permitidos.';

  if (!(COLOMBIAN_DEPARTMENTS as readonly string[]).includes(value('department'))) errors.department = 'Selecciona el departamento.';

  if (value('postalCode') && !/^\d{6}$/.test(value('postalCode'))) errors.postalCode = 'El código postal tiene 6 dígitos.';
  return errors;
};

export const hasErrors = <T>(errors: Errors<T>): boolean => Object.keys(errors).length > 0;
