# Implementation Plan

Estado: `[ ]` pendiente, `[~]` en curso, `[x]` terminado y verificado.

## Entorno verificado (Fase 1)
- Node v26.13.1, npm 11.20.0 (usar `npm.cmd` en PowerShell por la política de scripts), git 2.56.1, Docker 29.9.3, AWS CLI 2.43.5, gh 2.106.0.
- AWS: identidad `arn:aws:iam::055896257711:user/dev-aws` (permisos por validar antes del despliegue).
- GitHub: sesión `gh` activa como `emanuel1244`, scopes `repo`, `workflow`.
- Git: sin `user.name`/`user.email` globales. Los commits usan `-c user.name/-c user.email` con la cuenta de GitHub, sin tocar la configuración.

## Hechos de la API Wompi Sandbox (fuente: docs.wompi.co)
- Base URL Sandbox: `https://sandbox.wompi.co/v1`. Llaves `pub_test_`, `prv_test_`, `test_events_`, `test_integrity_`.
- Tokenización cifrada (recomendada): `GET /tokens/keys/tokenization` y `POST /tokens/cards` con un JWE (RSA-OAEP-256, A256GCM) en `payload`, autenticado con la llave pública. El navegador tokeniza directamente con Wompi; el backend nunca recibe número de tarjeta ni CVC.
- Transacción: `POST /transactions` con `acceptance_token`, `amount_in_cents`, `currency=COP`, `reference`, `signature` (SHA256 de `referencia + monto + moneda + secreto de integridad`), `customer_email`, `payment_method {type: CARD, token, installments}`.
- Consulta: `GET /transactions/{id}`. Estados: `PENDING`, `APPROVED`, `DECLINED`, `VOIDED`, `ERROR`.
- Webhook `transaction.updated`: checksum SHA256 de los valores de `signature.properties` + `timestamp` + secreto de eventos, comparado con `X-Event-Checksum`. Wompi responde con reintentos si no recibe 200.
- Tarjetas Sandbox: `4242 4242 4242 4242` aprueba, `4111 1111 1111 1111` rechaza, cualquier otra da `ERROR`.
- Pendiente de confirmar al implementar: obtención del `acceptance_token` (`GET /merchants/{public_key}`).

## Decisiones de infraestructura (a documentar en ARCHITECTURE.md)
- Lambda dentro de VPC para llegar a RDS en subredes privadas. Lambda también debe llamar a Wompi (internet) y a Secrets Manager: requiere NAT (Gateway ~US$32/mes, o NAT instance ~US$4/mes) o VPC endpoint solo para Secrets Manager. Se presentará el costo y se pedirá autorización antes de crear recursos.
- Conexiones: Prisma con `connection_limit=1` en Lambda; RDS Proxy como opción si el costo se autoriza.
- Migraciones: ejecutadas por una Lambda/tarea dedicada, no al arrancar la API.

## Fases
- [x] Fase 1: análisis, verificación de herramientas, lectura de documentación Wompi.
- [ ] Fase 2: backend (dominio, puertos, ROP, Prisma, endpoints, Swagger).
- [ ] Fase 3: integración de pagos y webhooks.
- [ ] Fase 4: frontend (cinco pantallas, Redux, recuperación).
- [ ] Fase 5: pruebas, cobertura > 80 % por proyecto, E2E.
- [ ] Fase 6: seguridad y diseño.
- [ ] Fase 7: AWS (requiere autorización de costos).
- [ ] Fase 8: entrega, `FINAL_AUDIT.md`, repositorio público (requiere autorización).

## Ramas
`main` / `develop` / `docs/project-documentation` / `feature/backend-domain` / `feature/backend-inventory` / `feature/backend-transactions` / `feature/payment-integration` / `feature/payment-webhooks` / `feature/frontend-*` / `test/*` / `infra/aws-deployment`.
Remoto: https://github.com/emanuel1244/online-store-checkout (privado hasta la entrega, autorizado por el usuario). Cada rama se integra en `develop` mediante PR; `develop` pasa a `main` en la entrega.

## Bloqueos y datos que necesito del usuario
1. Llaves Sandbox en `backend/.env` y `frontend/.env` locales (nunca en el chat).
2. Autorización de costos AWS (Fase 7).
3. Autorización para cambiar el repositorio a público (Fase 8).
