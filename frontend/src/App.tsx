import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { ProductPage } from './pages/ProductPage';
import { ResultPage } from './pages/ResultPage';
import { SummaryPage } from './pages/SummaryPage';
import styles from './App.module.css';

export function App() {
  return (
    <>
      <a className={styles.skip} href="#content">
        Saltar al contenido
      </a>
      <header className={styles.header}>
        <Link to="/" className={styles.logo}>
          Nova<span>Store</span>
        </Link>
        <span className={styles.badge}>Pago seguro · Sandbox</span>
      </header>
      <div id="content">
        <Routes>
          <Route path="/" element={<ProductPage />} />
          <Route path="/checkout/summary" element={<SummaryPage />} />
          <Route path="/checkout/result" element={<ResultPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </>
  );
}
