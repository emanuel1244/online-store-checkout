# Plan de implementación

Estado: `[x]` terminado y verificado, `[~]` parcial, `[ ]` pendiente.

## Fases
- [x] **Análisis:** requisitos, arquitectura (`ARCHITECTURE.md`), modelo de datos y estrategia de ramas.
- [x] **Backend:** dominio, puertos, casos de uso con ROP, Prisma, PostgreSQL, migraciones con `CHECK`, seed, API REST, Swagger y validaciones (PR #2, #3 y #5).
- [x] **Pagos:** tokenización en el navegador, tokens de aceptación, firma de integridad, cobro único, consulta de estado, webhooks firmados, idempotencia y reconciliación (PR #6).
- [x] **Frontend:** las 5 pantallas, Redux con 4 slices, recuperación del progreso, backdrop, validaciones e imágenes WebP (PR #7).
- [x] **Calidad:** Jest en backend y frontend por encima del 85 %, E2E con Playwright (mocks, responsive y Sandbox real) (PR #7, #8 y #10).
- [x] **Seguridad:** OWASP, HTTPS, CSP, HSTS, Helmet, CORS, límite de peticiones y secretos en Secrets Manager (`SECURITY.md`).
- [x] **AWS:** CloudFormation con CloudFront, S3, API Gateway, Lambda, RDS, Secrets Manager, CloudWatch y EventBridge. Desplegado y verificado con pagos contra el Sandbox (PR #9).
- [~] **Entrega:** README, `FINAL_AUDIT.md`, PR a `main` y repositorio público.

## Hechos de la integración (documentación oficial de la pasarela)
- **Sandbox de la prueba:** entorno UAT. La URL se configura en `PAYMENT_API_URL`, nunca en el código. Las llaves usan el prefijo `stagtest_`.
- **Tokenización:** `POST /tokens/cards` con la llave pública, desde el navegador.
- **Tokens de aceptación:** `GET /merchants/info` con el header `x-merchant-public-key`. El endpoint con la llave en la URL se retiró el 31/10/2026.
- **Transacción:** `POST /transactions` con `signature` = SHA-256(referencia + monto + moneda + secreto de integridad).
- **Webhook:** checksum SHA-256 de los valores de `signature.properties`, más `timestamp` y el secreto de eventos.

## Decisiones tomadas en el camino
- **Puerto local:** PostgreSQL local en el 5433, porque el 5432 lo usa un PostgreSQL instalado en Windows.
- **NAT:** instancia `t4g.micro`. La cuenta está en el plan gratuito de AWS, que rechaza `t4g.nano`.
- **Migraciones en Lambda:** las aplica un migrador SQL propio, porque el CLI de Prisma no corre en un sistema de archivos de solo lectura.
- **Autenticación:** sin Cognito. La compra es de invitado y ningún endpoint pertenece a un usuario.
