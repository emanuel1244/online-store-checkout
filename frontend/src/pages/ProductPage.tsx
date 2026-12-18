import { useEffect } from 'react';
import { Product } from '../api/types';
import { Alert, Button, Spinner } from '../components/ui';
import { formatCop } from '../lib/format';
import { useAppDispatch, useAppSelector } from '../store';
import { fetchProducts, openDetails, selectProduct } from '../store/slices';
import { CheckoutModal } from './CheckoutModal';
import styles from './pages.module.css';

const LOW_STOCK = 3;

function ProductCard({ product, onBuy }: { product: Product; onBuy: (id: string) => void }) {
  const soldOut = product.availableStock === 0;
  return (
    <article className={styles.productCard} aria-labelledby={`product-${product.id}`}>
      <div className={styles.productImage}>
        <img
          src={product.imageUrl}
          srcSet={`${product.imageUrl.replace('.webp', '-400.webp')} 400w, ${product.imageUrl} 800w`}
          sizes="(min-width: 960px) 30vw, (min-width: 640px) 45vw, 100vw"
          alt={product.name}
          width={800}
          height={800}
          loading="lazy"
          decoding="async"
        />
      </div>
      <div className={styles.productBody}>
        <h2 id={`product-${product.id}`} className={styles.productName}>
          {product.name}
        </h2>
        <p className={styles.productDescription}>{product.description}</p>
        <div className={styles.productFooter}>
          <p className={styles.price}>{formatCop(product.priceInCents)}</p>
          <p className={soldOut ? styles.stockOut : product.availableStock <= LOW_STOCK ? styles.stockLow : styles.stock}>
            {soldOut ? 'Agotado' : `${product.availableStock} ${product.availableStock === 1 ? 'unidad disponible' : 'unidades disponibles'}`}
          </p>
        </div>
        <Button block disabled={soldOut} onClick={() => onBuy(product.id)}>
          {soldOut ? 'Sin existencias' : 'Pagar con tarjeta de crédito'}
        </Button>
      </div>
    </article>
  );
}

/** Screens 1 and 5: product catalogue with live stock from the API. */
export function ProductPage() {
  const dispatch = useAppDispatch();
  const { items, status, error } = useAppSelector((state) => state.product);
  const step = useAppSelector((state) => state.checkout.step);

  useEffect(() => {
    void dispatch(fetchProducts());
  }, [dispatch]);

  const buy = (id: string) => {
    dispatch(selectProduct(id));
    dispatch(openDetails({ quantity: 1 }));
  };

  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <h1>Tecnología para tu día a día</h1>
        <p>Envío a toda Colombia. Pago seguro con tarjeta de crédito.</p>
      </section>

      {status === 'loading' && items.length === 0 && (
        <div className={styles.center}>
          <Spinner label="Cargando productos" />
        </div>
      )}
      {status === 'failed' && (
        <div className={styles.stack}>
          <Alert>{error}</Alert>
          <Button variant="secondary" onClick={() => void dispatch(fetchProducts())}>
            Reintentar
          </Button>
        </div>
      )}

      <div className={styles.grid}>
        {items.map((product) => (
          <ProductCard key={product.id} product={product} onBuy={buy} />
        ))}
      </div>

      {step === 'details' && <CheckoutModal />}
    </main>
  );
}
