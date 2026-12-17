# Arquitectura

La aplicación es una tienda de una sola página: el cliente ve un producto, paga con tarjeta en el Sandbox de la pasarela y recibe el resultado. El frontend es una SPA en React y el backend una API en NestJS sobre PostgreSQL.

```text
Navegador (React SPA)
  |-- archivos estáticos ----> CloudFront --> S3 (privado)
  |-- /api/* ----------------> API Gateway --> Lambda (NestJS)
  |                                              |-- RDS PostgreSQL (subred privada)
  |                                              |-- Secrets Manager
  |                                              '-- API de la pasarela (Sandbox)
  '-- tokenización de tarjeta --> API de la pasarela (solo llave pública)

Pasarela --> webhook --> API Gateway --> Lambda
```

Los datos de la tarjeta salen del navegador directo hacia la pasarela para tokenizarse. Al backend solo llega el token, nunca el número ni el CVC.

## Backend

Usé arquitectura hexagonal (puertos y adaptadores). La idea es que las reglas del negocio no sepan nada de NestJS, Prisma ni de la pasarela, y así se pueden probar solas.

```text
backend/src
├── domain/          Entidades, value objects, errores y puertos (interfaces). TypeScript puro.
├── application/     Casos de uso. Cada uno devuelve un Result en vez de lanzar excepciones.
├── adapters/
│   ├── inbound/     Controladores HTTP y webhook (delgados, solo validan y traducen).
│   └── outbound/    Repositorios Prisma, cliente HTTP de la pasarela, verificación de firmas.
├── infrastructure/  Configuración, cliente Prisma, logs, handler de Lambda.
└── shared/          Tipo Result y utilidades para encadenar pasos.
```

Las dependencias apuntan hacia adentro: los adaptadores conocen el dominio, pero el dominio no conoce a nadie. NestJS solo se usa para conectar cada puerto con su adaptador (`useFactory`), por eso los casos de uso son clases normales.

### Railway Oriented Programming

`shared/result.ts` define `Result<T, E>`, que puede ser éxito (`ok`) o error (`err`), y un pequeño `Railway` para encadenar pasos asíncronos. Si un paso falla, los siguientes no se ejecutan. Por ejemplo, crear una transacción es:

```text
validar cantidad -> cargar producto -> verificar que esté activo -> verificar stock
  -> cargar cliente -> reservar stock y crear la transacción
```

Los errores de negocio tienen un código (`INSUFFICIENT_STOCK`, `TRANSACTION_NOT_FOUND`, etc.) y el controlador lo traduce a un código HTTP en un solo lugar. Las excepciones quedan para fallas reales de infraestructura, como la base de datos caída, y terminan en un 500 genérico.

## Flujo de pago

1. `POST /api/customers` crea el cliente o lo actualiza si el correo ya existe.
2. `POST /api/transactions` valida producto, cantidad y stock, y calcula el total en el servidor: precio x cantidad + tarifa base + envío. En una sola transacción de base de datos reserva el stock y crea la transacción, la orden y la entrega en estado `PENDING`. Devuelve una referencia única. Acepta un header `Idempotency-Key` para que un reintento no reserve dos veces.
3. El frontend pide los contratos de aceptación (`GET /api/payments/acceptance-tokens`), el usuario los acepta y el navegador tokeniza la tarjeta con la llave pública.
4. `POST /api/payments` recibe la referencia y el token. El backend marca la transacción como "pago solicitado" de forma atómica, así que un doble clic no cobra dos veces. Luego firma el pago con el secreto de integridad, lo crea en la pasarela con la llave privada y consulta el estado unos segundos.
5. Cuando llega un estado final, se aplica en una sola operación:
   - `APPROVED`: el stock reservado se descuenta, la orden pasa a `CONFIRMED` y la entrega a `ASSIGNED`.
   - `DECLINED`, `VOIDED`, `ERROR` o `EXPIRED`: el stock vuelve a estar disponible y la orden y la entrega se cancelan.
6. Si el pago queda pendiente, `GET /api/payments/:reference` le pregunta a la pasarela y actualiza. El webhook `POST /api/webhooks/payments` hace lo mismo cuando la pasarela notifica, después de verificar el checksum SHA-256 con el secreto de eventos.
7. Un proceso programado libera las reservas vencidas que nunca llegaron a la pasarela y reconcilia las que siguen pendientes.

Antes de aplicar cualquier estado que venga de la pasarela se compara la referencia, el monto en centavos y el id de la transacción con lo que tenemos guardado. Si algo no coincide, se ignora.

Si la pasarela rechaza la solicitud (por ejemplo, un token inválido), la transacción queda en `ERROR` y se libera el stock. Si en cambio hay un error de red, no sabemos si el cobro se hizo, así que la reserva se mantiene hasta que el webhook o la reconciliación aclaren el estado.

## Inventario

Aquí está la parte más delicada, porque dos clientes pueden intentar comprar la última unidad al mismo tiempo.

- La reserva es un único `UPDATE ... SET available_stock = available_stock - q WHERE available_stock >= q`. Si dos compras llegan juntas, PostgreSQL bloquea la fila y la segunda ya no cumple la condición, así que recibe `409 INSUFFICIENT_STOCK`.
- El cambio de estado de una transacción solo ocurre si sigue en `PENDING` (`WHERE status = 'PENDING'`). Si llega un webhook repetido, o el webhook y la consulta llegan a la vez, solo uno aplica el cambio y el stock no se toca dos veces.
- La tabla `payment_events` guarda cada notificación con una clave única, para auditoría y para descartar duplicados.
- La base de datos tiene restricciones `CHECK`: el stock nunca puede quedar negativo y el total siempre debe ser igual a la suma de sus partes.

Esto está probado contra PostgreSQL real: 6 compras simultáneas para 3 unidades venden exactamente 3, y de 5 solicitudes de pago simultáneas solo una gana.

## Infraestructura en AWS

La base de datos va en subredes privadas y Lambda dentro de la misma VPC. El grupo de seguridad de RDS solo acepta conexiones al puerto 5432 desde el grupo de seguridad de Lambda.

El problema es que Lambda dentro de una VPC no tiene salida a internet, y la necesita para llamar a la pasarela y a Secrets Manager. Un NAT Gateway resuelve eso, pero cuesta unos 32 USD al mes más el tráfico. Para una demo en Sandbox elegí una instancia NAT (t4g.nano, unos 3 USD al mes). Es una sola instancia sin alta disponibilidad administrada, algo aceptable para este caso pero no para producción.

Otras decisiones:

- Conexiones: cada contenedor de Lambda abre una sola conexión (`connection_limit=1`) y la concurrencia de la función está limitada, para no agotar las conexiones de una `db.t4g.micro` sin tener que pagar RDS Proxy.
- Secretos: un solo secreto en Secrets Manager con la URL de la base de datos y las llaves de la pasarela, leído cuando arranca la Lambda. Nada queda en el código, en las plantillas ni en variables de entorno en texto plano.
- Migraciones y seed: como la base es privada, se ejecutan desde una invocación de Lambda dentro de la VPC y no desde un equipo local.
- Frontend: bucket S3 privado servido por CloudFront con Origin Access Control y una política de encabezados de seguridad (HSTS, CSP, X-Frame-Options, etc.).
- API: CloudFront enruta `/api/*` hacia API Gateway, así el frontend y la API comparten origen y todo va por HTTPS.

Los costos finales se confirman antes de desplegar.
