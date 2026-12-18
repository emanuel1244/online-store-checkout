# Auditoría final: matriz de evaluación (150 puntos)

Cada criterio indica su estado, la evidencia verificable, dónde está y qué se ejecutó. Las cifras vienen de ejecuciones reales registradas en los PR y en el README.

| # | Criterio | Pts | Estado | Evidencia principal |
|---|---|---:|---|---|
| 1 | README completo | 5 | Cumplido | `README.md`: arquitectura, estructura, modelo de datos, instalación, variables, endpoints, Swagger público, pruebas con cobertura real, despliegue, URLs, Git e IA |
| 2 | Imágenes rápidas y sin desbordes | 5 | Cumplido | WebP propios de 3 a 9 KB en dos tamaños con `srcset`, `loading="lazy"` y dimensiones fijas. Las E2E `layout` verifican que no haya scroll horizontal en 4 resoluciones (`e2e/screenshots/`) |
| 3 | Flujo completo de compra y pago | 20 | Cumplido | 5 pantallas. Pagos contra el Sandbox real desde el navegador (`e2e` `sandbox`: 2 de 2) y desde AWS (4242 → APPROVED, stock 10→9; 4111 → DECLINED, stock sin cambios) |
| 4 | API funcionando | 20 | Cumplido | 15 endpoints REST con DTOs, validación, códigos HTTP y Swagger público (`/api/docs`). 50 pruebas de integración contra PostgreSQL y health en AWS `{"status":"ok","database":"up"}` |
| 5 | Cobertura > 80 % (frontend y backend) | 30 | Cumplido | Backend unitarias: 99,86 % de sentencias sobre todo `src/` (105 pruebas, sin BD). Frontend: 99,81 % (59 pruebas). Umbral de 85 % en Jest |
| 6 | Aplicación y API en la nube | 20 | Cumplido | https://d28gf7r7w2xi0.cloudfront.net con CloudFront, S3, API Gateway, Lambda, RDS, Secrets Manager y CloudWatch, todo con CloudFormation (`infrastructure/`) |
| B1 | OWASP, HTTPS y encabezados | 5 | Cumplido | Mozilla Observatory **A+ (115), 12 de 12**. HSTS, CSP, Helmet, CORS, límite de peticiones, firma de webhooks y secretos en Secrets Manager (`SECURITY.md`) |
| B2 | Responsive y multi-navegador | 5 | Cumplido* | Mobile-first, iPhone SE verificado con capturas. E2E en Edge/Chromium localmente; Firefox y WebKit (Safari) en el CI de GitHub Actions |
| B3 | Calidad de CSS | 10 | Cumplido | CSS Modules con variables de diseño, Grid y Flexbox, mobile-first, estados hover, focus, disabled y loading, `prefers-reduced-motion`, modal como hoja inferior y foco visible |
| B4 | Código limpio | 10 | Cumplido | TypeScript estricto, ESLint (`typescript-eslint`, límite de complejidad, sin `any`) sin errores en los dos proyectos, controladores delgados y nombres de dominio claros |
| B5 | Hexagonal / Ports & Adapters | 10 | Cumplido | `domain/` sin dependencias externas, `domain/ports` con interfaces y adaptadores en `adapters/inbound` y `adapters/outbound`. Los puertos se conectan en `app.module.ts` con `useFactory` |
| B6 | Railway Oriented Programming | 10 | Cumplido | `shared/result.ts` (`Result` y `Railway`). Todos los casos de uso devuelven `Result` y encadenan pasos que se detienen en el primer error; `unwrap` lo traduce a HTTP en un solo lugar |
| | **Total** | **150** | | |

\* Las pruebas en Firefox y WebKit corren en el CI. Su resultado está en la pestaña Actions del repositorio.

## Detalle por criterio

### 3. Flujo de compra
- **Pantalla 1:** producto, stock e imagen, todo desde la API. El botón se deshabilita cuando no hay stock.
- **Pantalla 2:** modal con validación (Luhn, vencimiento, CVC, titular y entrega), logos de Visa y Mastercard, y tokenización en el navegador.
- **Pantalla 3:** resumen calculado por el servidor, con el botón de pago dentro de un `Backdrop`, indicador de procesamiento y bloqueo de doble clic.
- **Pantalla 4:** estado verificado por el backend (aprobado, rechazado, pendiente con consultas periódicas o error).
- **Pantalla 5:** regreso a la tienda con el stock recargado.
- **Recuperación:** el progreso vive en Redux con persistencia en `sessionStorage`, sin número de tarjeta, CVC ni token.
- **Transacción `PENDING`:** se crea al pasar al resumen. La justificación está en el README, sección "Integración con el Sandbox".

### 4. API
- **Recursos:** productos (3 GET), clientes (POST y GET), transacciones (POST y GET), pagos (GET de aceptación, POST de cobro y GET de estado), webhook (POST), órdenes (GET), entregas (GET) y health.
- **Consistencia:** el inventario es atómico (`UPDATE ... WHERE available_stock >= q`) y está probado con concurrencia real: 6 compras para 3 unidades venden exactamente 3. Hay idempotencia (`Idempotency-Key`), cobro único y webhooks idempotentes.

### 5. Cobertura (ejecución real, `scripts/verify.ps1`)
| Proyecto | Sentencias | Ramas | Funciones | Líneas |
|---|---|---|---|---|
| Backend: unitarias | 99,86 % (720/721) | 97,02 % | 99,45 % | 100 % |
| Frontend | 99,81 % (537/538) | 95,74 % | 99,26 % | 100 % |

### Proceso
- **Git:** PRs por funcionalidad (#1 a #10) con commits progresivos y ramas `feature/*`, `fix/*`, `test/*`, `infra/*` y `docs/*`.
- **Repositorio:** nombre `online-store-checkout`. El código y la documentación no mencionan a la empresa y ninguna credencial está versionada.

## Riesgos residuales
- La tokenización usa la variante simple por HTTPS en lugar de JWE.
- La instancia NAT es única, sin alta disponibilidad administrada.
- El webhook depende de que se registre la URL en el dashboard del Sandbox. Mientras tanto, la consulta periódica y el job resuelven los pagos pendientes.
