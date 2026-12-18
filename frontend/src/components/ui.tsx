import { ButtonHTMLAttributes, ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { CardSummary } from '../api/types';
import styles from './ui.module.css';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
  loading?: boolean;
  block?: boolean;
};

export function Button({ variant = 'primary', loading = false, block = false, disabled, children, className, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      className={[styles.button, styles[variant], block ? styles.block : '', className ?? ''].join(' ')}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading && <Spinner small />}
      <span>{children}</span>
    </button>
  );
}

export function Spinner({ small = false, label }: { small?: boolean; label?: string }) {
  return (
    <span className={small ? styles.spinnerSmall : styles.spinner} role={label ? 'status' : undefined} aria-label={label}>
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

export function Alert({ tone = 'danger', children }: { tone?: 'danger' | 'warning' | 'success'; children: ReactNode }) {
  return (
    <div className={`${styles.alert} ${styles[`alert_${tone}`]}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Accessible dialog: focus trap, Escape to close, body scroll lock. Full-screen sheet on small phones. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // Kept in a ref so re-renders (every keystroke) do not re-run the effect and steal focus.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
      if (event.key === 'Tab' && dialogRef.current) {
        const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('disabled'));
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previouslyFocused?.focus?.();
    };
  }, []);

  return createPortal(
    <div className={styles.overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialogRef}>
        <header className={styles.dialogHeader}>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Cerrar">
            ×
          </button>
        </header>
        <div className={styles.dialogBody}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Backdrop: dims the page and holds a bottom sheet with the payment action (Screen 3). */
export function Backdrop({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className={styles.backdrop}>
      <section className={styles.sheet} aria-label={label}>
        {children}
      </section>
    </div>
  );
}

const BRAND_LABEL: Record<CardSummary['brand'], string> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
  AMEX: 'American Express',
  UNKNOWN: 'Tarjeta',
};

export function CardBrandLogo({ brand }: { brand: CardSummary['brand'] }) {
  if (brand === 'VISA') {
    return (
      <svg className={styles.brand} viewBox="0 0 48 32" role="img" aria-label={BRAND_LABEL.VISA}>
        <rect width="48" height="32" rx="5" fill="#1a1f71" />
        <text x="24" y="21" textAnchor="middle" fontSize="13" fontWeight="700" fontStyle="italic" fill="#fff" fontFamily="Arial">
          VISA
        </text>
      </svg>
    );
  }
  if (brand === 'MASTERCARD') {
    return (
      <svg className={styles.brand} viewBox="0 0 48 32" role="img" aria-label={BRAND_LABEL.MASTERCARD}>
        <rect width="48" height="32" rx="5" fill="#252525" />
        <circle cx="19" cy="16" r="8" fill="#eb001b" />
        <circle cx="29" cy="16" r="8" fill="#f79e1b" fillOpacity="0.9" />
      </svg>
    );
  }
  return (
    <svg className={styles.brand} viewBox="0 0 48 32" role="img" aria-label={BRAND_LABEL[brand]}>
      <rect width="48" height="32" rx="5" fill="#dde2ec" />
      <rect x="6" y="9" width="36" height="4" rx="2" fill="#5a6478" />
      <rect x="6" y="19" width="14" height="4" rx="2" fill="#5a6478" />
    </svg>
  );
}

export const brandLabel = (brand: CardSummary['brand']): string => BRAND_LABEL[brand];
