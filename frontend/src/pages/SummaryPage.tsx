import { useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Alert, Backdrop, Button, CardBrandLogo, Spinner, brandLabel } from '../components/ui';
import { formatCop } from '../lib/format';
import { useAppDispatch, useAppSelector } from '../store';
import { openDetails, payTransaction, refreshTransaction } from '../store/slices';
import styles from './pages.module.css';

/** Screen 3: server-calculated summary; the pay button lives inside the Backdrop. */
export function SummaryPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { current: transaction, status, error } = useAppSelector((state) => state.transaction);
  const { card, cardToken, quantity } = useAppSelector((state) => state.checkout);
  const paying = status === 'paying';

  // After a reload the payment may already have been processed: ask the server first.
  useEffect(() => {
    if (transaction && !cardToken) void dispatch(refreshTransaction(transaction.reference));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (transaction && transaction.status !== 'PENDING') navigate('/checkout/result', { replace: true });
  }, [transaction, navigate]);

  if (!transaction) return <Navigate to="/" replace />;

  const pay = async () => {
    const result = await dispatch(payTransaction());
    if (payTransaction.fulfilled.match(result) || result.payload?.code === 'TRANSACTION_NOT_PAYABLE') {
      navigate('/checkout/result');
    }
  };

  const reenterCard = () => {
    dispatch(openDetails({ quantity }));
    navigate('/');
  };

  return (
    <main className={styles.page}>
      <Backdrop label="Resumen de la compra">
        <h1 className={styles.sheetTitle}>Resumen de tu compra</h1>
        <dl className={styles.summary}>
          <div>
            <dt>Producto</dt>
            <dd>
              {transaction.productName}
              {transaction.quantity > 1 && ` × ${transaction.quantity}`}
            </dd>
          </div>
          <div>
            <dt>Precio del producto</dt>
            <dd>{formatCop(transaction.amountInCents)}</dd>
          </div>
          <div>
            <dt>Tarifa base</dt>
            <dd>{formatCop(transaction.baseFeeInCents)}</dd>
          </div>
          <div>
            <dt>Envío</dt>
            <dd>{formatCop(transaction.shippingCostInCents)}</dd>
          </div>
          <div className={styles.total}>
            <dt>Total</dt>
            <dd>{formatCop(transaction.totalAmountInCents)}</dd>
          </div>
        </dl>

        {card && (
          <p className={styles.cardLine}>
            <CardBrandLogo brand={card.brand} />
            <span>
              {brandLabel(card.brand)} terminada en {card.lastFour}
            </span>
          </p>
        )}

        {error && <Alert>{error.message}</Alert>}

        {cardToken ? (
          <Button block onClick={() => void pay()} loading={paying}>
            {paying ? 'Procesando pago…' : `Pagar ${formatCop(transaction.totalAmountInCents)}`}
          </Button>
        ) : (
          <div className={styles.stack}>
            <Alert tone="warning">Por seguridad no guardamos tu tarjeta. Ingresa sus datos de nuevo para pagar.</Alert>
            <Button block onClick={reenterCard}>
              Ingresar datos de la tarjeta
            </Button>
          </div>
        )}
        <Button variant="ghost" block onClick={() => navigate('/')} disabled={paying}>
          Seguir comprando
        </Button>
      </Backdrop>

      {paying && (
        <div className={styles.processing} role="status" aria-live="polite">
          <Spinner />
          <p>Estamos confirmando tu pago con la pasarela. No cierres esta ventana.</p>
        </div>
      )}
    </main>
  );
}
