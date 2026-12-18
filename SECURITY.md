# Seguridad

Resumen de las medidas aplicadas, organizado por los riesgos del OWASP Top 10 (2021) que aplican a esta aplicación.

## Datos de tarjeta

- El número, el CVC y la fecha de la tarjeta solo existen en el estado local del formulario. El navegador los envía directo a la pasarela (`POST /tokens/cards`) con la **llave pública**, por HTTPS.
- El backend recibe únicamente un token de un solo uso (`tok_...`). Si alguien envía un número de tarjeta en lugar del token, la API responde 400.
- A Redux y a `sessionStorage` llegan solo la marca y los últimos 4 dígitos. Las pruebas E2E verifican que el número, el CVC y el token no aparezcan en `sessionStorage` ni en las peticiones al backend.
- Ningún dato de tarjeta se guarda en la base de datos ni en los logs.

## A01 Control de acceso

- La compra es de invitado, sin cuentas de usuario, como pide la prueba. No hay endpoints de administración: los productos se cargan con el seed.
- La referencia de cada transacción incluye 64 bits aleatorios (`crypto.randomBytes`), así que no se puede adivinar. Es la única forma de consultar una transacción.
- Las respuestas de la API no exponen el correo del cliente, el id de la transacción en la pasarela ni datos internos.
- No uso Cognito ni JWT porque ningún endpoint pertenece a un usuario autenticado. Si se agregara un panel de administración, se protegería con un autorizador JWT de API Gateway.

## A02 Fallas criptográficas

- Todo el tráfico va por HTTPS: CloudFront redirige HTTP a HTTPS y envía HSTS de 2 años. API Gateway y la pasarela solo aceptan TLS.
- RDS tiene el almacenamiento cifrado y la conexión usa `sslmode=require`. Los buckets S3 usan cifrado AES-256.
- La firma de integridad del pago (SHA-256 de `referencia + monto + moneda + secreto`) se calcula solo en el servidor.
- La firma de los webhooks se verifica con SHA-256 y comparación en tiempo constante (`timingSafeEqual`).

## A03 Inyección

- Todas las consultas pasan por Prisma, que parametriza los valores. El único SQL sin parámetros son los archivos de migración versionados del repositorio.
- Los DTOs se validan con `class-validator` y `whitelist` + `forbidNonWhitelisted`: un campo desconocido, como `totalAmountInCents`, se rechaza con 400.
- Nombres, direcciones y teléfonos se validan con expresiones regulares que no admiten `<`, `>` ni caracteres de control.
- React escapa todo el contenido. No hay `dangerouslySetInnerHTML`.

## A04 Diseño inseguro

- **El cliente no controla el precio ni el estado.** El total se calcula en el servidor, y la base de datos lo garantiza además con un `CHECK (total = monto + tarifa + envío)`.
- **Un pago se aprueba solo con información de la pasarela,** obtenida por consulta del backend o por un webhook firmado. Antes de aplicarla se compara la referencia, el monto en centavos y el id de la transacción.
- **Inventario atómico.** La reserva es un `UPDATE ... WHERE available_stock >= q` y los cambios de estado exigen `WHERE status = 'PENDING'`. No hay venta doble ni descuento doble: las pruebas lo verifican con concurrencia real contra PostgreSQL.
- **Idempotencia.** La creación de transacciones acepta el header `Idempotency-Key`. Cada transacción se cobra una sola vez, gracias a un claim atómico. Los webhooks repetidos se descartan con una clave única en `payment_events`.

## A05 Configuración de seguridad

- **Backend:** Helmet para los encabezados, CORS limitado a `CORS_ORIGINS` y sin `x-powered-by`.
- **CloudFront:** el frontend sale con CSP (`default-src 'self'`; `connect-src` limitado a la API de la pasarela; `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y `Permissions-Policy`.
- **Arranque:** la aplicación no inicia si falta una variable obligatoria o si detecta llaves o URLs de producción de la pasarela. Solo acepta Sandbox.
- **Errores:** el filtro global responde 500 genérico ante cualquier error inesperado. El detalle va solo al log.

## A07 Abuso y automatización

- Límite global de 120 peticiones por minuto por IP (`@nestjs/throttler`) y de 10 pagos por minuto en `POST /api/payments`.
- API Gateway limita además a 25 peticiones por segundo, con ráfagas de 50.

## A08 Integridad de datos y software

- **Webhooks:** el checksum se calcula con las propiedades que indica cada evento, más el `timestamp` y el secreto de eventos. Si la firma no es válida, la API responde 401 y no aplica nada. Si el evento es válido pero no aplicable, responde 200 para que la pasarela no reintente sin sentido.
- **Dependencias:** las versiones están fijadas en `package.json` y `package-lock.json`.

## A09 Registro y monitoreo

- CloudWatch Logs guarda los logs de las 3 Lambdas y los access logs de API Gateway, con retención de 14 días.
- Una alarma de CloudWatch avisa cuando la API registra errores.
- Los logs nunca incluyen secretos, llaves, datos de tarjeta ni cuerpos de petición. Solo registran códigos de error, referencias y estados.

## A10 SSRF

- El backend solo llama a la URL de la pasarela que viene de la configuración. Ningún valor enviado por el usuario se usa como URL.

## Secretos y mínimo privilegio

- **Local:** las llaves están en `backend/.env` y `frontend/.env`. Git ignora ambos archivos; solo se versionan los `.env.example`.
- **AWS:** hay dos secretos en Secrets Manager. `checkout/database` tiene una contraseña generada por AWS. `checkout/app` guarda las llaves del Sandbox y lo escribe el script de despliegue sin imprimir los valores. La Lambda lee los secretos al arrancar; no van en variables de entorno, en plantillas ni en el código.
- El frontend solo recibe la llave pública. Las llaves privada, de eventos y de integridad nunca salen del backend.
- El rol de las Lambdas solo tiene `AWSLambdaVPCAccessExecutionRole` y `secretsmanager:GetSecretValue` sobre esos dos secretos.

## Red (AWS)

- RDS está en subredes privadas, sin acceso público. Su grupo de seguridad solo acepta el puerto 5432 desde el grupo de seguridad de las Lambdas.
- Las Lambdas están en subredes privadas y salen a internet por una instancia NAT, que solo acepta tráfico de la VPC. La instancia exige IMDSv2.
- El bucket del frontend es privado y solo CloudFront lo lee, mediante Origin Access Control.

## Verificación externa

[Mozilla Observatory](https://developer.mozilla.org/en-US/observatory/analyze?host=d28gf7r7w2xi0.cloudfront.net) sobre la URL desplegada: **A+ (115 puntos), 12 de 12 pruebas superadas, ninguna fallida**.

## Limitaciones conocidas

- **Tokenización:** se usa la tokenización simple por HTTPS. La pasarela recomienda la tokenización cifrada con JWE, que está pendiente como mejora.
- **NAT:** es una sola instancia, sin alta disponibilidad administrada. Es suficiente para una demo; en producción se usaría un NAT Gateway.
- **API Gateway:** el endpoint `execute-api` también es público. El acceso previsto es por CloudFront, y los límites de peticiones aplican en los dos caminos.
