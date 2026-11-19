# Alta de un tenant nuevo

Guía de referencia para dar de alta un cliente. Cubre **todo** lo que hay que tocar:
schema de base de datos, variables de entorno del backend, dominio del frontend y
configuración de la pasarela de pago.

> **Regla de oro**: dar de alta un tenant **no requiere tocar código**. Todo se resuelve
> con un schema nuevo en Postgres + variables de entorno + un dominio. Si te encontrás
> editando un `.ts` para que ande un cliente, algo se salió del patrón.

---

## 0. Modelo mental — qué es "un tenant"

Un tenant son tres cosas que tienen que coincidir:

| Pieza | Dónde vive | Quién la usa |
|---|---|---|
| **Nombre del tenant** (`f5_booking_1`) | Nombre del **schema** de Postgres | `SET search_path` en `middlewares/db.ts` |
| **Dominio del frontend** (`canchas-pepe.com`) | Vercel + DNS | Header `Origin`/`Referer` de cada request |
| **Mapeo dominio → tenant** | Env var `TENANT_HOST_MAP` del backend | `middlewares/resolveTenant.ts` |

El backend **no** adivina el tenant: `resolveTenant` lee el hostname del `Origin`
(o `Referer` en navegaciones top-level, como el botón de Google) y lo busca en
`TENANT_HOST_MAP`. Si el dominio no está mapeado → `400 Tenant resolution failed`.

Un solo backend y un solo proyecto de Vercel sirven a **todos** los tenants. La marca
(nombre, logo, dirección) sale de `GET /tenant/profile`, que es público y se resuelve
por dominio. No se hace un build de frontend por cliente.

---

## 1. Datos a pedirle al cliente antes de empezar

- Nombre comercial del complejo (va en el header de la app)
- Dirección y teléfono (opcionales pero recomendados)
- Logo (URL pública; se guarda como `logo_url`)
- Dominio que va a usar (o si usamos un subdominio nuestro)
- Zona horaria (si no es Buenos Aires)
- **Porcentaje de seña** (ej. `50` = 50 %). Es obligatorio, ver §4.
- Reglas de negocio: anticipación mínima/máxima, horas mínimas para cancelar
- Email de la cuenta de MercadoPago con la que va a cobrar

---

## 2. Elegir el nombre del tenant

Se valida contra `^[a-z0-9_]{1,63}$` en **cuatro** lugares (`resolveTenant.ts`,
`db.ts`, `migrate.js`, `paymentController.ts`). Entonces:

- minúsculas, números y guión bajo. **Sin guiones medios, sin puntos, sin mayúsculas**
  (`resolveTenant` convierte `-` en `_` al normalizar, pero es mejor no depender de eso)
- máximo 63 caracteres
- **no se puede cambiar después**: queda pegado al nombre del schema, al
  `notification_url` de cada pago en vuelo y a los `external_reference`
  (`tenant:paymentId`) que ya viajaron a MercadoPago

Convención actual: `f5_booking_<n>` (el primer cliente real es `f5_booking_1`).

```
TENANT=f5_booking_2
```

---

## 3. Crear el schema en la base

Desde `f5_turnos_app/`, con `DATABASE_URL` apuntando a la base correcta (Neon en prod):

```bash
node src/config/dbinit.js f5_booking_2
```

Esto crea el schema, todos los tipos (`role_enum`, `payment_status`,
`payment_provider_enum`, …), todas las tablas, los índices, la constraint de
exclusión `excl_reservation_no_overlap` y siembra `PaymentMethod` (1=cash, 2=online).

### ⚠️ Marcar las migraciones como aplicadas (paso que se olvida siempre)

`dbinit.js` ya está al día: crea el schema con todo lo que las migraciones
`0001`–`0004` fueron agregando históricamente. Si después corrés
`npm run migrate f5_booking_2`, **falla**: `0003` referencia la tabla vieja
`"TenantPaymentConfig"`, que en un schema nuevo no existe.

Entonces, en un tenant recién creado, hay que registrar las migraciones existentes
como ya aplicadas para que las **futuras** sí corran:

```sql
SET search_path TO "f5_booking_2", public;

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO schema_migrations (name) VALUES
  ('0001_add_processing_payment_status.sql'),
  ('0002_reservation_payment_catchup.sql'),
  ('0003_add_mp_oauth_columns.sql'),
  ('0004_generic_payment_providers.sql'),
  ('0005_singleton_tenant_config.sql')
ON CONFLICT DO NOTHING;
```

> Actualizá esa lista cuando agregues migraciones nuevas: **todo archivo que ya esté
> incluido en `dbinit.js` va acá**. Y ojo con `node src/config/migrate.js --all`:
> aborta al primer tenant que falle, así que un tenant nuevo mal registrado te
> bloquea las migraciones de todos los demás.

---

## 4. Cargar perfil y reglas de negocio

```bash
npx ts-node src/config/setupTenantProfile.ts \
  f5_booking_2 \
  "Complejo Pepe" \
  "Av. Siempreviva 742" \
  "1145678900" \
  "https://cdn.ejemplo.com/logo-pepe.png" \
  "America/Argentina/Buenos_Aires" \
  "https://canchas-pepe.com" \
  60 \
  30 \
  24 \
  50
```

Orden posicional de los argumentos:

| # | Argumento | Default | Notas |
|---|---|---|---|
| 1 | `tenant` | — | obligatorio |
| 2 | `name` | — | obligatorio, se muestra en la app |
| 3 | `address` | `null` | |
| 4 | `phone` | `null` | |
| 5 | `logo_url` | `null` | |
| 6 | `timezone` | `America/Argentina/Buenos_Aires` | |
| 7 | **`frontend_url`** | `null` | **crítico, ver abajo** |
| 8 | `min_anticipation_minutes` | `60` | |
| 9 | `max_anticipation_days` | `30` | |
| 10 | `min_cancellation_hours` | `24` | |
| 11 | **`deposit_percentage`** | — | **obligatorio en la primera corrida** |

### Dos trampas de este script

1. **`deposit_percentage` es `NOT NULL` sin default en la tabla**, así que en el alta
   hay que pasarlo sí o sí. Si lo omitís, el script corta antes de escribir nada con un
   mensaje explícito. En corridas posteriores sí se puede omitir: conserva el valor ya
   guardado.

2. **`frontend_url` es lo que usan los redirects de pago y de OAuth.** Cargalo
   **antes** de conectar MercadoPago (§7): el callback de OAuth copia
   `TenantProfile.frontend_url` a `TenantPaymentProviderConfig.frontend_url`, y de ahí
   salen las `back_urls` del checkout. Si estaba vacío, los pagos del cliente
   terminan redirigiendo a `http://localhost:5173`.

> El script es idempotente: `TenantProfile` y `TenantBusinessConfig` son tablas
> singleton (`CHECK (id = 1)`), así que re-correrlo actualiza la fila existente y los
> argumentos que omitas conservan su valor actual. No siempre fue así — hasta la
> migración `0005` cada corrida insertaba una fila nueva.

### Qué se puede editar después desde el panel y qué no

| Campo | Editable desde `/admin/settings` |
|---|---|
| `name`, `address`, `phone` | ✅ |
| `min_booking_anticipation_minutes`, `max_booking_anticipation_days`, `min_cancellation_hours`, `deposit_percentage` | ✅ |
| `timezone`, `logo_url`, `frontend_url` | ❌ — solo por script o SQL |

---

## 5. Variables de entorno del backend

Estas son las **únicas** que cambian al sumar un tenant (las tres son listas
separadas por coma; hay que **agregar**, no reemplazar):

```bash
# Mapeo dominio → schema. Sin esta línea el tenant no existe para el backend.
TENANT_HOST_MAP=canchas-uno.com=f5_booking_1,canchas-pepe.com=f5_booking_2

# Hosts permitidos. Si está definida y el host no está, responde 403.
TENANT_ALLOWED_HOSTS=canchas-uno.com,canchas-pepe.com

# Allowlist de tenants (opcional). Si está definida, el tenant tiene que estar.
TENANT_ALLOWLIST=f5_booking_1,f5_booking_2

# CORS: el navegador del cliente no llega si su origen no está acá.
CORS_ORIGIN=https://canchas-uno.com,https://canchas-pepe.com
```

> `TENANT_HOST_MAP` se parsea **una sola vez al arrancar el proceso**
> (`resolveTenant.ts` lo evalúa a nivel de módulo). Después de editarla hay que
> **redeployar / reiniciar el backend** — no alcanza con guardar la variable en Render.

Si el cliente va a entrar por `https://www.canchas-pepe.com` **y** por
`https://canchas-pepe.com`, mapeá **los dos hostnames** en las tres variables.

### Variables que NO se tocan por tenant

Son de plataforma, compartidas por todos los clientes:

| Variable | Rol |
|---|---|
| `DATABASE_URL` / `PGSSLMODE` | Conexión a Postgres (una base, N schemas) |
| `ENCRYPTION_KEY` | Encripta tokens de pasarela + firma el `state` de OAuth |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` | Login con Google (callback fijo, el tenant viaja en `state`) |
| `MP_CLIENT_ID` / `MP_CLIENT_SECRET` / `MP_OAUTH_REDIRECT_URI` | App de MercadoPago de la plataforma |
| `MP_WEBHOOK_SECRET` | Secreto de firma de webhooks, compartido por todos los tenants conectados por OAuth |
| `BACKEND_URL` | Base del `notification_url` que se manda a la pasarela |
| `FRONTEND_URL` | **Solo fallback** cuando no se pudo resolver el tenant |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Emails (reset de password) |
| `PENDING_RESERVATION_TIMEOUT_MINUTES` | Purga de reservas colgadas |
| `DEFAULT_TENANT` | Legado — `resolveTenant` ya no lo usa |

---

## 6. Frontend (Vercel)

No hace falta un proyecto nuevo ni un build por cliente. Sobre el proyecto existente:

1. **Domains → Add**: agregar `canchas-pepe.com` (y `www.` si aplica).
2. Configurar el DNS en el registrador del cliente según lo que indique Vercel
   (`A` a la IP de Vercel, o `CNAME` a `cname.vercel-dns.com`).
3. Esperar el certificado SSL.
4. `VITE_API_URL` ya apunta al backend y es la misma para todos: **no se toca**.
5. El `rewrites` de `vercel.json` ya manda todo a `index.html` (SPA).

El título de pestaña (`index.html` → `TurnosApp`) y el favicon **son globales**, no
por tenant. Si un cliente pide marca propia en la pestaña, eso sí es un cambio de
código y hoy no está soportado.

---

## 7. Conectar MercadoPago

**Recomendado: OAuth desde el panel** (los tokens se refrescan solos).

1. Verificá que `TenantProfile.frontend_url` esté cargado (§4, trampa 2).
2. El admin del cliente entra a `https://canchas-pepe.com/admin/payments`.
3. Toca **"Conectar"** en la tarjeta de MercadoPago
   (`GET /payment/providers/mercadopago/oauth/start`).
4. Autoriza con **la cuenta de MP del cliente** y vuelve a
   `/admin/payments?provider=mercadopago&connection=connected`.
5. El callback guarda `access_token`, `refresh_token`, `account_id`, `public_key`,
   `token_expires_at`, `live_mode`, y deja `is_active = true` (baja cualquier otra
   pasarela: **solo una activa por tenant**, garantizado por el índice parcial
   `ux_payment_provider_single_active`).

No hay nada que copiar y pegar a mano: los tokens quedan encriptados en
`TenantPaymentProviderConfig` del schema del cliente.

> **`MP_OAUTH_TEST_MODE`**: si está en `true`, **toda** conexión que se haga mientras
> esté prendida pide un token de sandbox. Es un switch de deployment, no por tenant.
> Prendelo solo para pruebas y **apagalo antes de conectar un cliente real** — si no,
> el cliente queda con credenciales de test y no cobra nada de verdad.

### Alternativa: token estático (legacy)

Solo si el cliente no puede pasar por OAuth:

```bash
npx ts-node src/config/setupTenantPayment.ts \
  f5_booking_2 mercadopago APP_USR-xxxxx WEBHOOK_SECRET \
  https://canchas-pepe.com https://api.tudominio.com
```

Estos tokens **no expiran ni se refrescan** (`token_expires_at` queda `NULL`).

### Del lado de MercadoPago

No hay que registrar nada por cliente: el `MP_OAUTH_REDIRECT_URI` de la app es único
y el `notification_url` se arma solo por pago, como
`{BACKEND_URL}/payment/webhook/mercadopago/f5_booking_2`.

---

## 8. Crear el usuario admin del cliente

**No hay script para esto.** El registro siempre crea usuarios con rol `BASIC`.

1. El cliente se registra normalmente en `https://canchas-pepe.com/register`
   (o entra con Google).
2. Promoverlo por SQL, en el schema del tenant:

```sql
SET search_path TO "f5_booking_2", public;
UPDATE "User" SET role_id = 'ADMIN' WHERE LOWER(email) = 'admin@canchas-pepe.com';
```

Ojo: una vez que el usuario es `ADMIN`, ese email **no se puede volver a registrar**
(`register` devuelve 403 "Cannot register using an admin email"). Promové recién
después de que la cuenta exista y funcione.

---

## 9. Carga inicial de datos (la hace el cliente desde el panel)

Nada de esto necesita SQL. Orden obligatorio por las foreign keys:

1. **Tipos de cancha** (`/admin/resources`) — ej. "Fútbol 5", "Fútbol 7"
2. **Precios por duración** de cada tipo (`FieldTypeDurationPrice`) — ej. 60 min = $20000
3. **Canchas** (`Field`), cada una asociada a un tipo
4. **Disponibilidad** (`/admin/availability`) — ventanas horarias por cancha.
   Requiere un `employee_id`, que es un `User` del tenant → **el admin de §8 tiene
   que existir antes**
5. **Reglas de precio** (`PricingRule`, opcional) — descuentos por día/franja horaria

---

## 10. Checklist de verificación

```
[ ] node src/config/dbinit.js <tenant>
[ ] schema_migrations sembrada con las migraciones ya incluidas en dbinit
[ ] setupTenantProfile.ts corrido, con frontend_url y deposit_percentage
[ ] TENANT_HOST_MAP + TENANT_ALLOWED_HOSTS + TENANT_ALLOWLIST + CORS_ORIGIN actualizadas
[ ] Backend redeployado (las env de tenant se leen al arrancar)
[ ] Dominio agregado en Vercel + DNS + SSL ok
[ ] MP_OAUTH_TEST_MODE=false antes de conectar la cuenta real
[ ] MercadoPago conectado por OAuth desde /admin/payments
[ ] Usuario admin promovido a ADMIN
[ ] Tipos de cancha, precios, canchas y disponibilidad cargados
```

Smoke test end-to-end:

```bash
# 1. Resolución de tenant + perfil público (debe devolver el nombre del cliente)
curl -H "Origin: https://canchas-pepe.com" https://api.tudominio.com/tenant/profile

# 2. is_active debe ser true si MercadoPago quedó conectado
```

Después, en el navegador:

3. Login con email y con Google (verifica que el redirect vuelva al dominio del
   cliente y no a `FRONTEND_URL`)
4. Reserva de punta a punta con una tarjeta de prueba: el checkout debe abrir, y al
   volver la reserva tiene que quedar `CONFIRMED` y el pago `PAID`
5. Confirmar en los logs que llegó el webhook a
   `/payment/webhook/mercadopago/<tenant>`

---

## 11. Síntomas y causas más comunes

| Síntoma | Causa |
|---|---|
| `400 Tenant resolution failed. Configure TENANT_HOST_MAP` | El dominio no está en `TENANT_HOST_MAP`, o se editó la variable sin reiniciar el backend |
| `403 Host is not allowed` | Falta el dominio en `TENANT_ALLOWED_HOSTS` |
| `403 Tenant is not allowed` | Falta el tenant en `TENANT_ALLOWLIST` |
| Error de CORS en la consola del navegador | Falta el origen en `CORS_ORIGIN` |
| `400 Missing hostname` | Request sin `Origin` ni `Referer` (típico de probar con curl pelado) |
| Después de pagar, redirige a `localhost:5173` | `TenantProfile.frontend_url` estaba vacío cuando se conectó MercadoPago. Arreglar el perfil y **reconectar** la pasarela |
| `violates check constraint "chk_tenant_profile_singleton"` | Algo intentó insertar una segunda fila de `TenantProfile`/`TenantBusinessConfig`. Son tablas singleton: se actualiza la fila `id = 1`, no se inserta |
| Falta el porcentaje de seña al dar de alta | Faltó el argumento 11 de `setupTenantProfile.ts` |
| Migración falla en un tenant nuevo | Faltó sembrar `schema_migrations` (§3) |
| Pagos que nunca confirman | `MP_OAUTH_TEST_MODE` quedó en `true`, o el webhook no llega (revisar `BACKEND_URL`) |
| `relation "..." does not exist` | El `search_path` apunta a un schema que no existe: typo en el nombre del tenant en `TENANT_HOST_MAP` |

---

## 12. Rehacer un tenant desde cero

Destructivo — **borra todos los datos del cliente**:

```bash
npx ts-node src/config/resetTenant.ts f5_booking_2 CONFIRM
```

Y después repetir §3 en adelante. No hay script de baja: para desactivar un tenant
sin borrarlo, sacalo de `TENANT_HOST_MAP` y reiniciá el backend.

---

## Referencias en el código

| Qué | Dónde |
|---|---|
| Resolución de tenant por dominio | `f5_turnos_app/src/middlewares/resolveTenant.ts` |
| `search_path` + servicios por request | `f5_turnos_app/src/middlewares/db.ts` |
| DDL completo del schema | `f5_turnos_app/src/config/dbinit.js` |
| Migraciones | `f5_turnos_app/src/config/migrate.js` + `src/config/migrations/` |
| Perfil y reglas de negocio | `f5_turnos_app/src/config/setupTenantProfile.ts` |
| Token de pasarela manual | `f5_turnos_app/src/config/setupTenantPayment.ts` |
| Borrado de tenant | `f5_turnos_app/src/config/resetTenant.ts` |
| OAuth de pasarela | `f5_turnos_app/src/presentation/controllers/paymentProviderOAuthController.ts` |
| Rutas sin resolución de tenant (webhooks, callbacks) | `f5_turnos_app/src/presentation/routes/noTenantResolvedRouter.ts` |
| Flujo de pagos | `docs/payment-state-machine.md` |
