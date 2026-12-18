# Online Store Checkout

Tienda de una sola página que vende un catálogo de productos con pago con tarjeta de crédito en el **Sandbox** de una pasarela de pagos. El flujo tiene 5 pantallas: producto, datos de tarjeta y entrega, resumen, resultado y regreso a la tienda.

- **Frontend:** React 18 + TypeScript + Vite + Redux Toolkit + React Router + CSS Modules.
- **Backend:** NestJS + TypeScript + Prisma + PostgreSQL, con arquitectura hexagonal (Ports & Adapters) y Railway Oriented Programming.
- **Infraestructura:** AWS con CloudFormation: CloudFront, S3, API Gateway (HTTP API), Lambda, RDS PostgreSQL, Secrets Manager, CloudWatch y EventBridge.

## URLs públicas

| | URL |
|---|---|
| Aplicación | https://d28gf7r7w2xi0.cloudfront.net |
| API | https://d28gf7r7w2xi0.cloudfront.net/api (por ejemplo `/api/health`, `/api/products`) |
| Swagger | https://d28gf7r7w2xi0.cloudfront.net/api/docs |
| Webhook (Sandbox) | https://d28gf7r7w2xi0.cloudfront.net/api/webhooks/payments |

Desplegado en AWS `us-west-2` con `infrastructure/deploy.ps1`. Comprobado después del despliegue: `/api/health` responde `{"status":"ok","database":"up"}`, hay 3 productos cargados por el seed y el frontend responde 200 con los encabezados CSP y HSTS. El smoke test contra el Sandbox (`API_URL=https://d28gf7r7w2xi0.cloudfront.net/api npm run sandbox:smoke`) dio: tarjeta 4242 `APPROVED` con el stock bajando de 10 a 9, y tarjeta 4111 `DECLINED` con el stock sin cambios. Swagger y las rutas de la SPA responden 200.

## Arquitectura

```text
Navegador (React SPA)
  |-- estáticos ----------> CloudFront --> S3 privado (OAC)
  |-- /api/* -------------> CloudFront --> API Gateway --> Lambda (NestJS)
  |                                                          |-- RDS PostgreSQL (subred privada)
  |                                                          |-- Secrets Manager
  |                                                          '-- API de la pasarela (vía NAT)
  '-- tokenización -------> API de la pasarela (solo llave pública)
Pasarela --webhook--> /api/webhooks/payments
EventBridge (cada 5 min) --> Lambda jobs (vence reservas y reconcilia pagos pendientes)
```

El detalle y las decisiones están en [ARCHITECTURE.md](ARCHITECTURE.md). La seguridad está en [SECURITY.md](SECURITY.md).

### Estructura

```text
backend/
  src/domain/          entidades, value objects, errores y puertos (TypeScript puro)
  src/application/     casos de uso que devuelven Result<T, E>
  src/adapters/        controladores HTTP, webhook, repositorios Prisma y cliente de la pasarela
  src/infrastructure/  configuración, Prisma, migrador, scheduler y app HTTP
  src/shared/result.ts Result y Railway (ROP)
  src/lambda.ts        handlers de AWS: api, migrate y jobs
  prisma/              schema, migraciones y seed
  test/unit|integration
frontend/
  src/pages/           las 5 pantallas
  src/store/           4 slices de Redux y persistencia segura
  src/api/             cliente HTTP y tokenización de la tarjeta
  src/lib/             validaciones, utilidades de tarjeta y formato
e2e/                   Playwright: mocks, responsive y Sandbox real
infrastructure/        plantillas de CloudFormation y deploy.ps1
.github/workflows/     CI
```

## Modelo de datos

| Tabla | Campos principales | Restricciones |
|---|---|---|
| `products` | id, name, description, price_in_cents, image_url, active | `CHECK price > 0` |
| `inventory` | product_id (único), available_stock, reserved_stock | `CHECK >= 0` en ambos stocks |
| `customers` | full_name, email (único), phone | |
| `transactions` | reference (única), idempotency_key (única), customer_id, product_id, quantity, amount, base_fee, shipping_cost, total, status, provider_transaction_id (único), payment_requested_at, expires_at | `CHECK total = monto + tarifa + envío`; índice (status, expires_at) |
| `orders` | transaction_id (único), customer_id, product_id, quantity, status | |
| `deliveries` | order_id (único), recipient_name, address, city, department, postal_code, phone, status | |
| `payment_events` | transaction_id, source, event_key (único), provider_status | Auditoría y deduplicación de notificaciones |

Estados: la transacción puede estar en `PENDING`, `APPROVED`, `DECLINED`, `VOIDED`, `ERROR` o `EXPIRED`. La orden, en `PENDING`, `CONFIRMED` o `CANCELLED`. La entrega, en `PENDING`, `ASSIGNED` o `CANCELLED`. Todos los montos son enteros en centavos de COP.

## Ejecución local

Requisitos: Node 20 o superior y Docker.

```bash
docker compose up -d                      # PostgreSQL 16 en localhost:5433 (+ base checkout_test)
cd backend && cp .env.example .env        # completar las llaves Sandbox
npm install && npx prisma migrate deploy && npm run prisma:seed
npm run start:dev                         # http://localhost:3000/api  (Swagger: /api/docs)

cd ../frontend && cp .env.example .env    # llave pública Sandbox
npm install && npm run dev                # http://localhost:5173 (proxy /api -> :3000)
```

### Variables de entorno

| Variable | Dónde | Uso |
|---|---|---|
| `DATABASE_URL`, `TEST_DATABASE_URL` | backend | PostgreSQL de desarrollo y de pruebas |
| `CORS_ORIGINS` | backend | Orígenes permitidos para el navegador |
| `WOMPI_API_URL` | backend | URL del Sandbox de la pasarela |
| `WOMPI_PUBLIC_KEY` | backend | Tokens de aceptación |
| `WOMPI_PRIVATE_KEY` | backend | Crear y consultar transacciones (solo backend) |
| `WOMPI_EVENTS_SECRET` | backend | Verificar los webhooks (solo backend) |
| `WOMPI_INTEGRITY_SECRET` | backend | Firma de integridad del pago (solo backend) |
| `BASE_FEE_IN_CENTS`, `SHIPPING_COST_IN_CENTS`, `RESERVATION_TTL_MINUTES` | backend | Tarifa base, envío y vigencia de la reserva |
| `VITE_PAYMENT_API_URL`, `VITE_PAYMENT_PUBLIC_KEY` | frontend | Tokenizar la tarjeta (solo la llave pública) |

Los archivos `.env` están en `.gitignore`. En AWS las llaves viven en Secrets Manager.

## API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/products`, `/api/products/:id`, `/api/products/:id/inventory` | Catálogo y stock |
| POST | `/api/customers` | Crea el cliente o lo actualiza por correo |
| POST | `/api/transactions` | Crea la transacción `PENDING`, reserva stock y calcula el total en el servidor (header opcional `Idempotency-Key`) |
| GET | `/api/transactions/:reference` | Consulta una transacción |
| GET | `/api/payments/acceptance-tokens` | Contratos que el comprador debe aceptar |
| POST | `/api/payments` | Cobra con el token de la tarjeta y devuelve el estado verificado |
| GET | `/api/payments/:reference` | Estado, reconciliando con la pasarela si sigue `PENDING` |
| POST | `/api/webhooks/payments` | Eventos de la pasarela (firma SHA-256 verificada) |
| GET | `/api/orders/:id`, `/api/deliveries/:id` | Orden y entrega |
| GET | `/api/health` | Estado de la API y de la base de datos |

Códigos de error: 400 (validación), 401 (firma de webhook inválida), 404, 409 (sin stock, pago repetido o idempotencia), 422, 429, 503 y 500 genérico. La documentación completa, con ejemplos, está en Swagger.

## Integración con el Sandbox

1. El navegador tokeniza la tarjeta con la llave pública (`POST /tokens/cards`).
2. El backend obtiene los tokens de aceptación (`GET /merchants/info`), firma el pago y crea la transacción con la llave privada (`POST /transactions`).
3. El backend consulta el estado por unos segundos (`GET /transactions/:id`). El webhook y el job programado resuelven los pagos que siguen pendientes.

Tarjetas de prueba: `4242 4242 4242 4242` se aprueba y `4111 1111 1111 1111` se rechaza (fecha futura y cualquier CVC de 3 dígitos).

## Pruebas

```bash
cd backend && npm run test:cov    # unitarias + integración (requiere docker compose up)
cd frontend && npm run test:cov   # unitarias + componentes (React Testing Library)
cd e2e && npm install && npm test # Playwright con mocks (iPhone SE + 4 resoluciones)
cd e2e && npm run test:sandbox    # contra el Sandbox real (backend corriendo)
cd backend && npm run sandbox:smoke  # pago aprobado y rechazado vía API contra el Sandbox
```

Las pruebas con mocks no dependen del Sandbox. Solo `test:sandbox` y `sandbox:smoke` llaman a la pasarela real.

### Resultados reales (última ejecución local)

| Proyecto | Pruebas | Sentencias | Ramas | Funciones | Líneas |
|---|---|---|---|---|---|
| Backend (unitarias + integración con PostgreSQL) | 133 / 133 | 99,85 % | 95,38 % | 99,41 % | 100 % |
| Frontend (unitarias + componentes) | 59 / 59 | 99,81 % | 95,74 % | 99,26 % | 100 % |
| E2E con mocks (Edge, iPhone SE + layouts) | 14 / 14 | | | | |
| E2E contra el Sandbox real | 2 / 2 | | | | |

El umbral configurado en Jest es del 85 % por proyecto. Las capturas de las 4 pantallas en 4 resoluciones están en `e2e/screenshots/`.

## Despliegue en AWS

```powershell
./infrastructure/deploy.ps1   # región us-west-2 por defecto
```

El script es idempotente y hace, en orden:
1. Crea el stack `checkout-artifacts`, con el bucket del paquete.
2. Compila el backend y lo empaqueta con el motor de Prisma para Linux.
3. Crea o actualiza el stack `checkout-app`.
4. Escribe las llaves Sandbox en Secrets Manager sin imprimirlas.
5. Invoca la Lambda `checkout-migrate`, que aplica las migraciones y el seed dentro de la VPC.
6. Sube el frontend a S3 e invalida CloudFront.
7. Comprueba la URL pública.

Decisiones principales:
- Las Lambdas y el RDS están en subredes privadas y salen a internet por una instancia NAT `t4g.micro`, la opción más barata y elegible en el plan gratuito.
- Cada Lambda abre una sola conexión a la base de datos.
- Los logs van a CloudWatch, con alarma de errores.

El costo estimado es de unos US$26 al mes. Todo se borra con `aws cloudformation delete-stack --stack-name checkout-app` y luego con `checkout-artifacts`, después de vaciar su bucket.

**Webhook:** hay que registrar la URL `https://<dominio>/api/webhooks/payments` en el dashboard de la pasarela, en el ambiente Sandbox.

## Git y Pull Requests

Uso Git Flow simplificado: `main` para la entrega, `develop` para integrar y ramas `feature/*`, `fix/*`, `test/*`, `infra/*` y `docs/*` que entran por PR con commits progresivos. Los PR están en el repositorio, desde el #1 (plan y arquitectura) hasta el de infraestructura.

## Limitaciones conocidas

- **Tokenización:** se usa la tokenización simple por HTTPS. La pasarela recomienda la tokenización cifrada con JWE, que está pendiente.
- **Navegadores:** las E2E corren en Edge (motor Chromium). Firefox y Safari (WebKit) no se han probado de forma automatizada.
- **Lint:** no hay configuración de ESLint ni Prettier. El tipado estricto lo verifica `tsc`.
- **NAT:** es una sola instancia, sin alta disponibilidad administrada.
