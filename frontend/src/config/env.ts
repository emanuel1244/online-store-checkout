/** Public build-time configuration. Mapped to a stub in Jest (import.meta is Vite-only). */
export const env = {
  apiUrl: import.meta.env.VITE_API_URL ?? '/api',
  paymentApiUrl: import.meta.env.VITE_PAYMENT_API_URL ?? '',
  paymentPublicKey: import.meta.env.VITE_PAYMENT_PUBLIC_KEY ?? '',
};
