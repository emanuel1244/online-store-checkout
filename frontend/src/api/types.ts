export interface Product {
  id: string;
  name: string;
  description: string;
  priceInCents: number;
  imageUrl: string;
  availableStock: number;
}

export type TransactionStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'VOIDED' | 'ERROR' | 'EXPIRED';

export interface Transaction {
  reference: string;
  status: TransactionStatus;
  statusMessage: string | null;
  productId: string;
  productName: string;
  quantity: number;
  amountInCents: number;
  baseFeeInCents: number;
  shippingCostInCents: number;
  totalAmountInCents: number;
  currency: string;
  orderId: string | null;
  deliveryId: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface AcceptanceTokens {
  acceptanceToken: string;
  acceptancePermalink: string;
  personalDataAuthToken: string;
  personalDataAuthPermalink: string;
}

/** Delivery and contact data. Never contains card data. */
export interface DeliveryInfo {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  department: string;
  postalCode: string;
}

export interface CardSummary {
  brand: 'VISA' | 'MASTERCARD' | 'AMEX' | 'UNKNOWN';
  lastFour: string;
}

export interface ApiErrorShape {
  status: number;
  code: string;
  message: string;
}
