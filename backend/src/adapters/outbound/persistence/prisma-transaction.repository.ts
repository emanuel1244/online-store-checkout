import { Prisma, PrismaClient } from '@prisma/client';
import { Delivery, Order } from '../../../domain/entities/delivery';
import { Transaction } from '../../../domain/entities/transaction';
import { DomainError, Errors } from '../../../domain/errors/domain-error';
import {
  NewPendingTransaction,
  OutcomeApplication,
  PaymentOutcome,
  TransactionRepository,
} from '../../../domain/ports/transaction-repository.port';
import { consumesStock } from '../../../domain/value-objects/transaction-status';
import { Result, err, ok } from '../../../shared/result';
import { isUniqueViolation, toTransaction, transactionInclude } from './prisma-mappers';

export class PrismaTransactionRepository implements TransactionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByReference(reference: string): Promise<Transaction | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { reference },
      include: transactionInclude,
    });
    return row ? toTransaction(row) : null;
  }

  async findByIdempotencyKey(key: string): Promise<Transaction | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { idempotencyKey: key },
      include: transactionInclude,
    });
    return row ? toTransaction(row) : null;
  }

  async createWithReservation(
    input: NewPendingTransaction,
  ): Promise<Result<Transaction, DomainError>> {
    try {
      return await this.prisma.$transaction(async (db) => {
        // Single conditional UPDATE: concurrent buyers cannot both take the last unit.
        const reservation = await db.inventory.updateMany({
          where: { productId: input.productId, availableStock: { gte: input.quantity } },
          data: {
            availableStock: { decrement: input.quantity },
            reservedStock: { increment: input.quantity },
          },
        });
        if (reservation.count === 0) {
          return err(Errors.insufficientStock());
        }
        const row = await db.transaction.create({
          data: {
            reference: input.reference,
            idempotencyKey: input.idempotencyKey,
            quantity: input.quantity,
            amountInCents: input.amountInCents,
            baseFeeInCents: input.baseFeeInCents,
            shippingCostInCents: input.shippingCostInCents,
            totalAmountInCents: input.totalAmountInCents,
            currency: input.currency,
            expiresAt: input.expiresAt,
            customer: { connect: { id: input.customerId } },
            product: { connect: { id: input.productId } },
            order: {
              create: {
                quantity: input.quantity,
                customer: { connect: { id: input.customerId } },
                product: { connect: { id: input.productId } },
                delivery: {
                  create: {
                    recipientName: input.shipping.recipientName,
                    address: input.shipping.address,
                    city: input.shipping.city,
                    department: input.shipping.department,
                    postalCode: input.shipping.postalCode ?? null,
                    phone: input.shipping.phone,
                  },
                },
              },
            },
          },
          include: transactionInclude,
        });
        return ok(toTransaction(row));
      });
    } catch (error) {
      if (isUniqueViolation(error, 'idempotency')) {
        return err(Errors.idempotencyConflict());
      }
      throw error;
    }
  }

  async claimPaymentRequest(reference: string, now: Date): Promise<boolean> {
    const claimed = await this.prisma.transaction.updateMany({
      where: { reference, status: 'PENDING', paymentRequestedAt: null, expiresAt: { gt: now } },
      data: { paymentRequestedAt: now },
    });
    return claimed.count === 1;
  }

  async attachProviderTransaction(reference: string, providerTransactionId: string): Promise<void> {
    await this.prisma.transaction.update({
      where: { reference },
      data: { providerTransactionId },
    });
  }

  applyOutcome(reference: string, outcome: PaymentOutcome): Promise<OutcomeApplication | null> {
    return this.prisma.$transaction(async (db) => {
      const current = await db.transaction.findUnique({
        where: { reference },
        select: { id: true, productId: true, quantity: true },
      });
      if (!current) {
        return null;
      }
      // Audit trail; duplicates of the same notification are skipped.
      await db.paymentEvent.createMany({
        data: [
          {
            transactionId: current.id,
            source: outcome.source,
            eventKey: outcome.eventKey,
            providerStatus: outcome.status,
          },
        ],
        skipDuplicates: true,
      });
      // Guarded transition: only one caller can move the transaction out of PENDING.
      const transition = await db.transaction.updateMany({
        where: { id: current.id, status: 'PENDING' },
        data: {
          status: outcome.status,
          statusMessage: outcome.statusMessage,
          finalizedAt: new Date(),
          ...(outcome.providerTransactionId
            ? { providerTransactionId: outcome.providerTransactionId }
            : {}),
        },
      });
      const applied = transition.count === 1;
      if (applied) {
        await this.applyEffects(db, current, consumesStock(outcome.status));
      }
      const row = await db.transaction.findUniqueOrThrow({
        where: { id: current.id },
        include: transactionInclude,
      });
      return { applied, transaction: toTransaction(row) };
    });
  }

  private async applyEffects(
    db: Prisma.TransactionClient,
    current: { id: string; productId: string; quantity: number },
    approved: boolean,
  ): Promise<void> {
    await db.inventory.update({
      where: { productId: current.productId },
      data: approved
        ? { reservedStock: { decrement: current.quantity } }
        : {
            reservedStock: { decrement: current.quantity },
            availableStock: { increment: current.quantity },
          },
    });
    await db.order.update({
      where: { transactionId: current.id },
      data: {
        status: approved ? 'CONFIRMED' : 'CANCELLED',
        delivery: { update: { status: approved ? 'ASSIGNED' : 'CANCELLED' } },
      },
    });
  }

  async findExpiredWithoutPayment(
    now: Date,
    staleClaimBefore: Date,
    limit: number,
  ): Promise<Transaction[]> {
    const rows = await this.prisma.transaction.findMany({
      where: {
        status: 'PENDING',
        providerTransactionId: null,
        expiresAt: { lt: now },
        OR: [{ paymentRequestedAt: null }, { paymentRequestedAt: { lt: staleClaimBefore } }],
      },
      include: transactionInclude,
      orderBy: { expiresAt: 'asc' },
      take: limit,
    });
    return rows.map(toTransaction);
  }

  async findPendingWithProvider(createdBefore: Date, limit: number): Promise<Transaction[]> {
    const rows = await this.prisma.transaction.findMany({
      where: {
        status: 'PENDING',
        providerTransactionId: { not: null },
        createdAt: { lte: createdBefore },
      },
      include: transactionInclude,
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return rows.map(toTransaction);
  }

  async findOrderById(id: string): Promise<Order | null> {
    const row = await this.prisma.order.findUnique({
      where: { id },
      include: { delivery: { select: { id: true } } },
    });
    return row
      ? {
          id: row.id,
          transactionId: row.transactionId,
          customerId: row.customerId,
          productId: row.productId,
          quantity: row.quantity,
          status: row.status,
          deliveryId: row.delivery?.id ?? null,
        }
      : null;
  }

  async findDeliveryById(id: string): Promise<Delivery | null> {
    const row = await this.prisma.delivery.findUnique({ where: { id } });
    return row
      ? {
          id: row.id,
          orderId: row.orderId,
          recipientName: row.recipientName,
          address: row.address,
          city: row.city,
          department: row.department,
          postalCode: row.postalCode,
          phone: row.phone,
          status: row.status,
        }
      : null;
  }
}
