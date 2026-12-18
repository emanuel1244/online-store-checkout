import { Module, Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import {
  CustomersController,
  HealthController,
  OrdersController,
  ProductsController,
  TransactionsController,
} from './adapters/inbound/http/controllers';
import { PrismaCustomerRepository } from './adapters/outbound/persistence/prisma-customer.repository';
import { PrismaProductRepository } from './adapters/outbound/persistence/prisma-product.repository';
import { PrismaTransactionRepository } from './adapters/outbound/persistence/prisma-transaction.repository';
import { CreateCustomerUseCase, GetCustomerUseCase } from './application/use-cases/customer.use-cases';
import { CreateTransactionUseCase } from './application/use-cases/create-transaction.use-case';
import { GetDeliveryUseCase, GetOrderUseCase } from './application/use-cases/order.use-cases';
import { GetTransactionUseCase } from './application/use-cases/payment-status.use-cases';
import {
  GetProductInventoryUseCase,
  GetProductUseCase,
  ListProductsUseCase,
} from './application/use-cases/product.use-cases';
import { PaymentsController } from './adapters/inbound/http/payments.controller';
import { PaymentWebhookController } from './adapters/inbound/webhooks/payment-webhook.controller';
import { ProviderEventVerifier } from './adapters/outbound/payments/provider-event.verifier';
import { ProviderPaymentGateway } from './adapters/outbound/payments/provider-payment.gateway';
import { PaymentOutcomeService } from './application/services/payment-outcome.service';
import { ExpireReservationsUseCase } from './application/use-cases/expire-reservations.use-case';
import { ProcessPaymentUseCase } from './application/use-cases/process-payment.use-case';
import {
  GetAcceptanceTokensUseCase,
  GetPaymentStatusUseCase,
  HandlePaymentEventUseCase,
} from './application/use-cases/payment-status.use-cases';
import { PAYMENT_EVENT_VERIFIER } from './domain/ports/payment-event-verifier.port';
import { PAYMENT_GATEWAY } from './domain/ports/payment-gateway.port';
import { ReservationsScheduler } from './infrastructure/scheduling/reservations.scheduler';
import { CUSTOMER_REPOSITORY } from './domain/ports/customer-repository.port';
import { PRODUCT_REPOSITORY } from './domain/ports/product-repository.port';
import { CLOCK, REFERENCE_GENERATOR } from './domain/ports/system.port';
import { TRANSACTION_REPOSITORY } from './domain/ports/transaction-repository.port';
import { APP_CONFIG, AppConfig, loadConfig } from './infrastructure/configuration/app-config';
import { PrismaService } from './infrastructure/database/prisma.service';
import { RandomReferenceGenerator, SystemClock } from './infrastructure/system/system.adapters';

/** Composition root: binds each domain port to its adapter and builds the framework-free use cases. */
const useCase = <T>(token: new (...args: never[]) => T, inject: unknown[], factory: (...deps: never[]) => T): Provider => ({
  provide: token,
  inject: inject as never[],
  useFactory: factory,
});

const adapters: Provider[] = [
  PrismaService,
  { provide: APP_CONFIG, useFactory: () => loadConfig() },
  { provide: PRODUCT_REPOSITORY, inject: [PrismaService], useFactory: (p: PrismaService) => new PrismaProductRepository(p) },
  { provide: CUSTOMER_REPOSITORY, inject: [PrismaService], useFactory: (p: PrismaService) => new PrismaCustomerRepository(p) },
  { provide: TRANSACTION_REPOSITORY, inject: [PrismaService], useFactory: (p: PrismaService) => new PrismaTransactionRepository(p) },
  { provide: CLOCK, useClass: SystemClock },
  { provide: REFERENCE_GENERATOR, useClass: RandomReferenceGenerator },
  { provide: PAYMENT_GATEWAY, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new ProviderPaymentGateway(c.paymentProvider) },
  {
    provide: PAYMENT_EVENT_VERIFIER,
    inject: [APP_CONFIG],
    useFactory: (c: AppConfig) => new ProviderEventVerifier(c.paymentProvider.eventsSecret),
  },
];

const paymentUseCases: Provider[] = [
  useCase(PaymentOutcomeService, [TRANSACTION_REPOSITORY], (r) => new PaymentOutcomeService(r)),
  useCase(GetAcceptanceTokensUseCase, [PAYMENT_GATEWAY], (g) => new GetAcceptanceTokensUseCase(g)),
  useCase(
    ProcessPaymentUseCase,
    [TRANSACTION_REPOSITORY, PAYMENT_GATEWAY, PaymentOutcomeService, CLOCK, APP_CONFIG],
    (transactions, gateway, outcomes, clock, config: AppConfig) =>
      new ProcessPaymentUseCase(transactions, gateway, outcomes, clock, config.checkout),
  ),
  useCase(
    GetPaymentStatusUseCase,
    [TRANSACTION_REPOSITORY, PAYMENT_GATEWAY, PaymentOutcomeService],
    (transactions, gateway, outcomes) => new GetPaymentStatusUseCase(transactions, gateway, outcomes),
  ),
  useCase(
    HandlePaymentEventUseCase,
    [PAYMENT_EVENT_VERIFIER, TRANSACTION_REPOSITORY, PaymentOutcomeService],
    (verifier, transactions, outcomes) => new HandlePaymentEventUseCase(verifier, transactions, outcomes),
  ),
  useCase(
    ExpireReservationsUseCase,
    [TRANSACTION_REPOSITORY, GetPaymentStatusUseCase, CLOCK],
    (transactions, status, clock) => new ExpireReservationsUseCase(transactions, status, clock),
  ),
  useCase(
    ReservationsScheduler,
    [ExpireReservationsUseCase, APP_CONFIG],
    (job, config: AppConfig) => new ReservationsScheduler(job, config.runScheduler),
  ),
];

const useCases: Provider[] = [
  useCase(ListProductsUseCase, [PRODUCT_REPOSITORY], (r) => new ListProductsUseCase(r)),
  useCase(GetProductUseCase, [PRODUCT_REPOSITORY], (r) => new GetProductUseCase(r)),
  useCase(GetProductInventoryUseCase, [PRODUCT_REPOSITORY], (r) => new GetProductInventoryUseCase(r)),
  useCase(CreateCustomerUseCase, [CUSTOMER_REPOSITORY], (r) => new CreateCustomerUseCase(r)),
  useCase(GetCustomerUseCase, [CUSTOMER_REPOSITORY], (r) => new GetCustomerUseCase(r)),
  useCase(GetTransactionUseCase, [TRANSACTION_REPOSITORY], (r) => new GetTransactionUseCase(r)),
  useCase(GetOrderUseCase, [TRANSACTION_REPOSITORY], (r) => new GetOrderUseCase(r)),
  useCase(GetDeliveryUseCase, [TRANSACTION_REPOSITORY], (r) => new GetDeliveryUseCase(r)),
  useCase(
    CreateTransactionUseCase,
    [PRODUCT_REPOSITORY, CUSTOMER_REPOSITORY, TRANSACTION_REPOSITORY, REFERENCE_GENERATOR, CLOCK, APP_CONFIG],
    (products, customers, transactions, references, clock, config: AppConfig) =>
      new CreateTransactionUseCase(products, customers, transactions, references, clock, config.checkout),
  ),
];

@Module({
  imports: [ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }])],
  controllers: [
    ProductsController,
    CustomersController,
    TransactionsController,
    PaymentsController,
    PaymentWebhookController,
    OrdersController,
    HealthController,
  ],
  providers: [...adapters, ...useCases, ...paymentUseCases, { provide: APP_GUARD, useClass: ThrottlerGuard }],
  exports: [...adapters, ExpireReservationsUseCase],
})
export class AppModule {}
