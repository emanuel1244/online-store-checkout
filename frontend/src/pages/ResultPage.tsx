import { useEffect, useRef } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { TransactionStatus } from '../api/types';
import { Alert, Button, Spinner } from '../components/ui';
import { formatCop } from '../lib/format';
import { useAppDispatch, useAppSelector } from '../store';
import { clearTransaction, fetchProducts, refreshTransaction, resetCheckout } from '../store/slices';
import styles from './pages.module.css';

export const POLL_INTERVAL_MS = 3000;
export const MAX_POLLS = 20;

const COPY: Record<TransactionStatus, { title: string; message: string; tone: string }> = {
  APPROVED: { title: 'Pago aprobado', message: 'Tu pedido está confirmado y pronto será enviado.', tone: styles.approved },
  DECLINED: { title: 'Pago rechazado', message: 'Tu banco rechazó el pago. No se hizo ningún cobro.', tone: styles.declined },
  VOIDED: { title: 'Pago anulado', message: 'El pago fue anulado. No se hizo ningún cobro.', tone: styles.declined },
  ERROR: { title: 'No pudimos procesar el pago', message: 'Ocurrió un error con la pasarela. No se hizo ningún cobro.', tone: styles.declined },
  EXPIRED: { title: 'La reserva venció', message: 'El tiempo para pagar terminó y liberamos el producto.', tone: styles.declined },
  PENDING: { title: 'Pago en verificación', message: 'La pasarela aún no confirma el pago. Actualizaremos el estado automáticamente.', tone: styles.pending },
};

/** Screen 4: the status shown is always the one verified by the backend. */
export function ResultPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { current: transaction, error } = useAppSelector((state) => state.transaction);
  const polls = useRef(0);
  const reference = transaction?.reference;
  const status = transaction?.status;

  useEffect(() => {
    if (reference) void dispatch(refreshTransaction(reference));
  }, [reference, dispatch]);

  useEffect(() => {
    if (!reference || status !== 'PENDING' || polls.current >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      void dispatch(refreshTransaction(reference));
    }, POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [reference, status, transaction, dispatch]);

  if (!transaction) return <Navigate to="/" replace />;

  const copy = COPY[transaction.status];
  const backToStore = () => {
    dispatch(resetCheckout());
    dispatch(clearTransaction());
    void dispatch(fetchProducts());
    navigate('/');
  };

  return (
    <main className={styles.page}>
      <section className={`${styles.result} ${copy.tone}`} aria-live="polite">
        <div className={styles.resultIcon} aria-hidden="true">
          {transaction.status === 'APPROVED' ? '✓' : transaction.status === 'PENDING' ? <Spinner /> : '!'}
        </div>
        <h1>{copy.title}</h1>
        <p>{transaction.statusMessage && transaction.status !== 'APPROVED' ? transaction.statusMessage : copy.message}</p>
        <dl className={styles.summary}>
          <div>
            <dt>Referencia</dt>
            <dd className={styles.reference}>{transaction.reference}</dd>
          </div>
          <div>
            <dt>Estado</dt>
            <dd>{transaction.status}</dd>
          </div>
          <div>
            <dt>Producto</dt>
            <dd>{transaction.productName}</dd>
          </div>
          <div className={styles.total}>
            <dt>Total</dt>
            <dd>{formatCop(transaction.totalAmountInCents)}</dd>
          </div>
        </dl>
        {error && <Alert tone="warning">{error.message}</Alert>}
        <Button block onClick={backToStore}>
          Volver a la tienda
        </Button>
      </section>
    </main>
  );
}
