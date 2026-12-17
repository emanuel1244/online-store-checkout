# Architecture

## Overview

Single-page checkout for one product catalogue with card payments processed through the payment provider Sandbox.

```text
Browser (React SPA)
  |  HTTPS
  |-- static assets ---------> CloudFront --> S3 (private, OAC)
  |-- /api/* ----------------> API Gateway (HTTP API) --> Lambda (NestJS)
  |                                                        |-- RDS PostgreSQL (private subnets)
  |                                                        |-- Secrets Manager
  |                                                        '-- Payment provider Sandbox API
  '-- card tokenization -----> Payment provider Sandbox API (public key only)
Payment provider --> webhook --> API Gateway --> Lambda
```

The card number and CVC go from the browser straight to the provider's tokenization endpoint. The backend only receives a single-use card token.

## Backend: hexagonal architecture (Ports & Adapters)

```text
backend/src
├── domain/            Pure TypeScript. No NestJS, Prisma or provider imports.
│   ├── entities/      Product, Customer, Transaction, Order, Delivery + business rules
│   ├── value-objects/ TransactionStatus, Quantity
│   ├── errors/        Typed domain errors (code + message)
│   └── ports/         Interfaces the application needs (repositories, gateway, clock...)
├── application/
│   ├── use-cases/     One class per operation, framework free, returning Result<T, DomainError>
│   └── services/      PaymentOutcomeService (shared by payment, webhook and reconciliation)
├── adapters/
│   ├── inbound/http/      Thin NestJS controllers + DTOs (validation, Swagger)
│   ├── inbound/webhooks/  Provider notification endpoint
│   └── outbound/          Prisma repositories, provider HTTP gateway, event signature verifier
├── infrastructure/    Configuration, Prisma client, logging, Lambda handler, scheduler
└── shared/            Result type and Railway helper (ROP)
```

Dependency rule: `adapters` and `infrastructure` depend on `application` and `domain`. Nothing in `domain` depends outward. NestJS wires the ports to adapters with `useFactory` providers, so use cases stay plain classes.

## Railway Oriented Programming

`shared/result.ts` defines `Result<T, E> = Ok<T> | Err<E>` and a `Railway` pipeline. Each use case step returns a `Result`; the first failure short-circuits the rest. Example (`CreateTransactionUseCase`):

```text
validateQuantity -> loadProduct -> ensureSellable -> ensureStock -> loadCustomer -> reserve
```

Controllers translate a `DomainError.code` into an HTTP status in one place. Exceptions are only used for infrastructure failures (database down, unexpected bugs), which a global filter turns into a generic 500.

## Payment flow

1. `POST /api/customers` creates or updates the customer by email.
2. `POST /api/transactions` (optional `Idempotency-Key` header): the server validates product, quantity and stock, computes `amount + base fee + shipping`, and in one database transaction reserves stock and creates the `PENDING` transaction, a `PENDING` order and a `PENDING` delivery. It returns a unique reference.
3. The browser loads the acceptance contracts from `GET /api/payments/acceptance-tokens`, the user accepts them, and the browser tokenizes the card with the provider using the public key.
4. `POST /api/payments` with the reference and card token. The server atomically claims the transaction (one payment per transaction), signs the request with the integrity secret, creates the provider transaction with the private key, then polls the provider for a short time.
5. The final status is applied atomically and idempotently:
   - `UPDATE transactions SET status = X WHERE reference = ? AND status = 'PENDING'`. If no row changes, the transaction was already final and nothing else happens.
   - `APPROVED`: reserved stock is consumed, the order becomes `CONFIRMED` and the delivery `ASSIGNED`.
   - `DECLINED`, `VOIDED`, `ERROR`, `EXPIRED`: the reserved stock returns to available stock, and the order and delivery become `CANCELLED`.
6. `GET /api/payments/:reference` reconciles a pending transaction by asking the provider. The webhook `POST /api/webhooks/payments` does the same when the provider notifies, after verifying the SHA-256 checksum with the events secret.
7. A scheduled job expires reservations that never reached the provider and reconciles old pending ones.

Before any provider status is applied, `PaymentOutcomeService` checks that the reference, the amount in cents and the provider transaction id match the local record.

## Inventory consistency

- Reservation is a single conditional statement: `available_stock = available_stock - q WHERE available_stock >= q`. Two buyers cannot both take the last unit. The second update matches zero rows and gets `409 INSUFFICIENT_STOCK`.
- Database `CHECK` constraints keep `available_stock >= 0` and `reserved_stock >= 0`.
- Status transitions are guarded by `status = 'PENDING'`, so duplicate webhooks, polling and retries never consume or release stock twice. `payment_events.event_key` is unique and keeps an audit trail of every notification.

## AWS infrastructure decisions

| Concern | Decision | Reason |
|---|---|---|
| Lambda to RDS | Lambda in private subnets of a dedicated VPC, RDS in private subnets, security group allows 5432 only from the Lambda SG | The database is never public |
| Lambda outbound (provider API, Secrets Manager) | NAT instance (t4g.nano) in a public subnet | A NAT Gateway costs about US$32/month plus data; for a sandbox demo the NAT instance costs about US$3/month. Trade-off: single instance, no managed high availability |
| Connections | Prisma `connection_limit=1` per Lambda container, reserved concurrency limit | Avoids exhausting `db.t4g.micro` connections without paying for RDS Proxy |
| Secrets | One Secrets Manager secret (DB URL, provider keys), read at cold start | No secrets in code, templates or plain environment variables |
| Migrations and seed | Run from a dedicated Lambda invocation (`migrate` handler) inside the VPC | The database is private, so migrations must run from inside the VPC |
| Frontend | Private S3 bucket + CloudFront with Origin Access Control and a response headers policy (HSTS, CSP, X-Frame-Options...) | HTTPS and security headers without a custom domain |
| API | API Gateway HTTP API, routed by CloudFront under `/api/*` | Same origin for the SPA and the API, HTTPS everywhere |

Final costs are confirmed with the user before deployment.
