import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Customer } from '../../../../domain/entities/customer';
import { Delivery, Order } from '../../../../domain/entities/delivery';
import { Product } from '../../../../domain/entities/product';
import { Transaction } from '../../../../domain/entities/transaction';
import { TRANSACTION_STATUSES } from '../../../../domain/value-objects/transaction-status';

export class ProductResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Audífonos inalámbricos ANC' }) name: string;
  @ApiProperty() description: string;
  @ApiProperty({ example: 28990000, description: 'COP cents' }) priceInCents: number;
  @ApiProperty({ example: '/images/products/headphones.webp' }) imageUrl: string;
  @ApiProperty({ example: 10 }) availableStock: number;

  static from(product: Product): ProductResponse {
    const { id, name, description, priceInCents, imageUrl, availableStock } = product;
    return { id, name, description, priceInCents, imageUrl, availableStock };
  }
}

export class InventoryResponse {
  @ApiProperty({ format: 'uuid' }) productId: string;
  @ApiProperty({ example: 10 }) availableStock: number;
}

export class CustomerResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() fullName: string;

  static from(customer: Customer): CustomerResponse {
    return { id: customer.id, fullName: customer.fullName };
  }
}

export class TransactionResponse {
  @ApiProperty({ example: 'TX-MJA1B2C3-9F8E7D6C5B4A3921' }) reference: string;
  @ApiProperty({ enum: TRANSACTION_STATUSES }) status: string;
  @ApiPropertyOptional({ nullable: true }) statusMessage: string | null;
  @ApiProperty({ format: 'uuid' }) productId: string;
  @ApiProperty() productName: string;
  @ApiProperty() quantity: number;
  @ApiProperty({ example: 28990000 }) amountInCents: number;
  @ApiProperty({ example: 500000 }) baseFeeInCents: number;
  @ApiProperty({ example: 1000000 }) shippingCostInCents: number;
  @ApiProperty({ example: 30490000 }) totalAmountInCents: number;
  @ApiProperty({ example: 'COP' }) currency: string;
  @ApiPropertyOptional({ nullable: true }) orderId: string | null;
  @ApiPropertyOptional({ nullable: true }) deliveryId: string | null;
  @ApiProperty() expiresAt: string;
  @ApiProperty() createdAt: string;

  /** Internal fields (customer email, provider id, claim timestamps) are not exposed. */
  static from(tx: Transaction): TransactionResponse {
    return {
      reference: tx.reference,
      status: tx.status,
      statusMessage: tx.statusMessage,
      productId: tx.productId,
      productName: tx.productName,
      quantity: tx.quantity,
      amountInCents: tx.amountInCents,
      baseFeeInCents: tx.baseFeeInCents,
      shippingCostInCents: tx.shippingCostInCents,
      totalAmountInCents: tx.totalAmountInCents,
      currency: tx.currency,
      orderId: tx.orderId,
      deliveryId: tx.deliveryId,
      expiresAt: tx.expiresAt.toISOString(),
      createdAt: tx.createdAt.toISOString(),
    };
  }
}

export class OrderResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ['PENDING', 'CONFIRMED', 'CANCELLED'] }) status: string;
  @ApiProperty({ format: 'uuid' }) productId: string;
  @ApiProperty() quantity: number;
  @ApiPropertyOptional({ nullable: true }) deliveryId: string | null;

  static from(order: Order): OrderResponse {
    const { id, status, productId, quantity, deliveryId } = order;
    return { id, status, productId, quantity, deliveryId };
  }
}

export class DeliveryResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) orderId: string;
  @ApiProperty({ enum: ['PENDING', 'ASSIGNED', 'CANCELLED'] }) status: string;
  @ApiProperty() recipientName: string;
  @ApiProperty() address: string;
  @ApiProperty() city: string;
  @ApiProperty() department: string;
  @ApiPropertyOptional({ nullable: true }) postalCode: string | null;

  static from(delivery: Delivery): DeliveryResponse {
    const { id, orderId, status, recipientName, address, city, department } = delivery;
    return { id, orderId, status, recipientName, address, city, department, postalCode: delivery.postalCode ?? null };
  }
}

export class ErrorResponse {
  @ApiProperty({ example: 409 }) statusCode: number;
  @ApiProperty({ example: 'INSUFFICIENT_STOCK' }) error: string;
  @ApiProperty({ example: 'Not enough units available for this product' }) message: string | string[];
}
