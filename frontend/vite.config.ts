import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same-origin /api in development, like CloudFront does in production.
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: { sourcemap: false, target: 'es2020' },
});
