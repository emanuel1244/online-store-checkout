import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { tokenizeCard } from '../api/card-tokenizer';
import { ApiError } from '../api/client';
import { DeliveryInfo } from '../api/types';
import { Alert, Button, CardBrandLogo, Modal } from '../components/ui';
import { detectBrand, digitsOnly, formatCardNumber, formatExpiry, parseExpiry } from '../lib/card';
import { formatCop } from '../lib/format';
import { COLOMBIAN_DEPARTMENTS, CardForm, Errors, hasErrors, validateCard, validateDelivery } from '../lib/validation';
import { useAppDispatch, useAppSelector } from '../store';
import { closeDetails, fetchAcceptance, selectSelectedProduct, submitCheckout } from '../store/slices';
import styles from './pages.module.css';

const EMPTY_DELIVERY: DeliveryInfo = { fullName: '', email: '', phone: '', address: '', city: '', department: '', postalCode: '' };
const EMPTY_CARD: CardForm = { number: '', expiry: '', cvc: '', holder: '' };

interface FieldProps {
  id: string;
  label: string;
  error?: string;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => JSX.Element;
  hint?: string;
}

function Field({ id, label, error, hint, children }: FieldProps) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy })}
      {error ? (
        <p id={`${id}-error`} className={styles.fieldError}>
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className={styles.fieldHint}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/**
 * Screen 2: card and delivery data. Card fields live only in this component's local state;
 * they are sent straight to the provider for tokenization and discarded.
 */
export function CheckoutModal() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const product = useAppSelector(selectSelectedProduct);
  const savedDelivery = useAppSelector((state) => state.customer.delivery);
  const { acceptance, status, error: submitError } = useAppSelector((state) => state.checkout);

  const [card, setCard] = useState<CardForm>(EMPTY_CARD);
  const [delivery, setDelivery] = useState<DeliveryInfo>(savedDelivery ?? EMPTY_DELIVERY);
  const [accepted, setAccepted] = useState({ terms: false, data: false });
  const [cardErrors, setCardErrors] = useState<Errors<CardForm>>({});
  const [deliveryErrors, setDeliveryErrors] = useState<Errors<DeliveryInfo>>({});
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [tokenizing, setTokenizing] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  useEffect(() => {
    if (!acceptance) void dispatch(fetchAcceptance());
  }, [acceptance, dispatch]);

  const brand = detectBrand(card.number);
  const busy = tokenizing || status === 'loading';

  const onCard = (key: keyof CardForm) => (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    const value =
      key === 'number' ? formatCardNumber(raw) : key === 'expiry' ? formatExpiry(raw) : key === 'cvc' ? digitsOnly(raw).slice(0, 4) : raw;
    setCard((current) => ({ ...current, [key]: value }));
  };

  const onDelivery = (key: keyof DeliveryInfo) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDelivery((current) => ({ ...current, [key]: event.target.value }));

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextCardErrors = validateCard(card);
    const trimmed = Object.fromEntries(Object.entries(delivery).map(([k, v]) => [k, v.trim()])) as unknown as DeliveryInfo;
    const nextDeliveryErrors = validateDelivery(trimmed);
    const acceptanceMissing = !accepted.terms || !accepted.data ? 'Debes aceptar los términos y la política de datos para continuar.' : null;
    setCardErrors(nextCardErrors);
    setDeliveryErrors(nextDeliveryErrors);
    setAcceptError(acceptanceMissing);
    setTokenError(null);
    if (hasErrors(nextCardErrors) || hasErrors(nextDeliveryErrors) || acceptanceMissing || !acceptance) return;

    setTokenizing(true);
    try {
      const expiry = parseExpiry(card.expiry) as { month: string; year: string };
      const cardToken = await tokenizeCard({
        number: digitsOnly(card.number),
        cvc: card.cvc,
        expMonth: expiry.month,
        expYear: expiry.year,
        holder: card.holder.trim(),
      });
      const lastFour = digitsOnly(card.number).slice(-4);
      setCard(EMPTY_CARD);
      const result = await dispatch(submitCheckout({ delivery: trimmed, card: { brand, lastFour }, cardToken }));
      if (submitCheckout.fulfilled.match(result)) navigate('/checkout/summary');
    } catch (error) {
      setTokenError(error instanceof ApiError ? error.message : 'No pudimos validar la tarjeta.');
    } finally {
      setTokenizing(false);
    }
  };

  if (!product) return null;

  return (
    <Modal title="Datos de pago y entrega" onClose={() => dispatch(closeDetails())}>
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        <p className={styles.modalProduct}>
          {product.name} · <strong>{formatCop(product.priceInCents)}</strong>
        </p>

        <fieldset className={styles.fieldset} disabled={busy}>
          <legend>Tarjeta de crédito</legend>
          <Field id="card-number" label="Número de tarjeta" error={cardErrors.number}>
            {(props) => (
              <div className={styles.inputWithLogo}>
                <input {...props} inputMode="numeric" autoComplete="cc-number" placeholder="4242 4242 4242 4242" value={card.number} onChange={onCard('number')} maxLength={23} />
                <CardBrandLogo brand={brand} />
              </div>
            )}
          </Field>
          <div className={styles.row}>
            <Field id="card-expiry" label="Vencimiento" error={cardErrors.expiry}>
              {(props) => <input {...props} inputMode="numeric" autoComplete="cc-exp" placeholder="MM/AA" value={card.expiry} onChange={onCard('expiry')} maxLength={5} />}
            </Field>
            <Field id="card-cvc" label="CVC" error={cardErrors.cvc}>
              {(props) => <input {...props} inputMode="numeric" autoComplete="cc-csc" placeholder="123" value={card.cvc} onChange={onCard('cvc')} maxLength={4} type="password" />}
            </Field>
          </div>
          <Field id="card-holder" label="Nombre del titular" error={cardErrors.holder}>
            {(props) => <input {...props} autoComplete="cc-name" placeholder="Como aparece en la tarjeta" value={card.holder} onChange={onCard('holder')} maxLength={120} />}
          </Field>
        </fieldset>

        <fieldset className={styles.fieldset} disabled={busy}>
          <legend>Datos de entrega</legend>
          <Field id="fullName" label="Nombre de quien recibe" error={deliveryErrors.fullName}>
            {(props) => <input {...props} autoComplete="name" value={delivery.fullName} onChange={onDelivery('fullName')} maxLength={120} />}
          </Field>
          <div className={styles.row}>
            <Field id="email" label="Correo electrónico" error={deliveryErrors.email}>
              {(props) => <input {...props} type="email" autoComplete="email" value={delivery.email} onChange={onDelivery('email')} maxLength={254} />}
            </Field>
            <Field id="phone" label="Teléfono" error={deliveryErrors.phone}>
              {(props) => <input {...props} type="tel" inputMode="tel" autoComplete="tel" placeholder="3001234567" value={delivery.phone} onChange={onDelivery('phone')} maxLength={20} />}
            </Field>
          </div>
          <Field id="address" label="Dirección" error={deliveryErrors.address}>
            {(props) => <input {...props} autoComplete="street-address" placeholder="Calle 10 # 43-12, apto 301" value={delivery.address} onChange={onDelivery('address')} maxLength={200} />}
          </Field>
          <div className={styles.row}>
            <Field id="department" label="Departamento" error={deliveryErrors.department}>
              {(props) => (
                <select {...props} autoComplete="address-level1" value={delivery.department} onChange={onDelivery('department')}>
                  <option value="">Selecciona…</option>
                  {COLOMBIAN_DEPARTMENTS.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="city" label="Ciudad" error={deliveryErrors.city}>
              {(props) => <input {...props} autoComplete="address-level2" value={delivery.city} onChange={onDelivery('city')} maxLength={80} />}
            </Field>
          </div>
          <Field id="postalCode" label="Código postal (opcional)" error={deliveryErrors.postalCode}>
            {(props) => <input {...props} inputMode="numeric" autoComplete="postal-code" value={delivery.postalCode} onChange={onDelivery('postalCode')} maxLength={6} />}
          </Field>
        </fieldset>

        <fieldset className={styles.fieldset} disabled={busy || !acceptance}>
          <legend className="visually-hidden">Aceptación de términos</legend>
          <label className={styles.check}>
            <input type="checkbox" checked={accepted.terms} onChange={(e) => setAccepted((a) => ({ ...a, terms: e.target.checked }))} />
            <span>
              Acepto los{' '}
              <a href={acceptance?.acceptancePermalink} target="_blank" rel="noopener noreferrer">
                términos y condiciones
              </a>{' '}
              de la pasarela de pagos.
            </span>
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={accepted.data} onChange={(e) => setAccepted((a) => ({ ...a, data: e.target.checked }))} />
            <span>
              Autorizo el{' '}
              <a href={acceptance?.personalDataAuthPermalink} target="_blank" rel="noopener noreferrer">
                tratamiento de mis datos personales
              </a>
              .
            </span>
          </label>
          {acceptError && <p className={styles.fieldError}>{acceptError}</p>}
        </fieldset>

        {(tokenError || submitError) && <Alert>{tokenError ?? submitError}</Alert>}
        <p className={styles.secureNote}>Los datos de tu tarjeta viajan por HTTPS directamente a la pasarela. Nosotros no los recibimos ni los guardamos.</p>
        <Button type="submit" block loading={busy}>
          {busy ? 'Validando…' : 'Continuar al resumen'}
        </Button>
      </form>
    </Modal>
  );
}
