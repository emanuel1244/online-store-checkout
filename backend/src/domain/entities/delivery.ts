export type DeliveryStatus = 'PENDING' | 'ASSIGNED' | 'CANCELLED';
export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED';

export interface ShippingAddress {
  readonly recipientName: string;
  readonly address: string;
  readonly city: string;
  readonly department: string;
  readonly postalCode?: string | null;
  readonly phone: string;
}

export interface Delivery extends ShippingAddress {
  readonly id: string;
  readonly orderId: string;
  readonly status: DeliveryStatus;
}

export interface Order {
  readonly id: string;
  readonly transactionId: string;
  readonly customerId: string;
  readonly productId: string;
  readonly quantity: number;
  readonly status: OrderStatus;
  readonly deliveryId: string | null;
}
