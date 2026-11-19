# Field Booking — API Backend

Plataforma multi-tenant de reservas para complejos deportivos (fútbol 5, pádel, etc.). Los jugadores reservan un turno desde la web y pagan una seña online. El dueño del complejo administra canchas, horarios, precios y pagos desde un panel de administración.

Este repositorio es la **API REST**. El cliente web está en [field_booking_frontend](https://github.com/FedericoRojo/field_booking_frontend).

> **Estado:** MVP en producción, en etapa de ajustes antes de sumar al primer cliente pago.

## Demo

Reserva de punta a punta: disponibilidad de turnos, pago de la seña con MercadoPago y confirmación por webhook

https://github.com/user-attachments/assets/40533a6c-3d42-4a42-a39c-72d62f3a1c67

La demo del panel de administración está en el [README del frontend](https://github.com/FedericoRojo/field_booking_frontend#demo).

---

## Qué hace

**Para los jugadores**
- Ver los turnos libres por cancha y duración, con descuentos por día y horario aplicados automáticamente
- Reservar y pagar la seña con MercadoPago Checkout
- Registrarse con email y contraseña o con Google, y recuperar la contraseña por email
- Ver y cancelar sus propias reservas, según las reglas de cancelación del complejo

**Para el dueño del complejo (admin)**
- Grilla diaria de horarios con el estado de cada reserva
- Reservas manuales para clientes que llaman o escriben por WhatsApp, incluidas reservas fijas semanales
- Gestión de tipos de cancha, canchas, precios por duración, horarios de apertura y reglas de descuento
- Reglas de negocio: % de seña, anticipación mínima y máxima para reservar, plazo de cancelación
- Conexión de su propia cuenta de MercadoPago con un clic (OAuth)
- Métricas: reservas e ingresos por medio de pago

---

## Aspectos técnicos destacados

### SaaS multi-tenant en un solo deploy
Un solo backend y una sola base de datos atienden a todos los clientes. Cada complejo tiene su **propio schema de PostgreSQL**. Un middleware resuelve el tenant a partir del dominio del request y setea el `search_path` para ese request, así los datos de un complejo no pueden filtrarse a otro. Sumar un cliente nuevo no requiere cambios de código: alcanza con un schema nuevo, una variable de entorno y un dominio. La guía completa de alta está en [docs/alta-de-tenant.md](docs/alta-de-tenant.md).

### Un flujo de pagos que resiste las fallas del mundo real
Los pagos online fallan de formas desprolijas: el usuario cierra la pestaña, los webhooks llegan tarde o duplicados, la API de la pasarela no responde. El flujo de reserva y pago es una **máquina de estados** explícita (`PENDING → PROCESSING → PAID / CANCELLED / FAILED`) con:
- **Webhooks idempotentes**: las notificaciones duplicadas se detectan y se ignoran.
- **Reconciliación lazy**: los pagos que quedan trabados en `PROCESSING` más allá de un TTL se consultan contra la pasarela la próxima vez que se leen, así que no hace falta un cron en segundo plano.
- **Actualizaciones atómicas y a prueba de condiciones de carrera**: los updates SQL condicionales (`WHERE status = 'PENDING'`) evitan que un webhook y una reconciliación confirmen los dos la misma reserva, y que dos reintentos simultáneos creen dos checkouts.
- **Sin reservas superpuestas, garantizado por la base de datos**: una constraint `EXCLUDE USING gist` de PostgreSQL rechaza reservas que se pisan en la misma cancha, aunque la lógica de la aplicación tenga un bug.

Cada transición, condición de carrera y caso borde está documentado en [docs/payment-state-machine.md](docs/payment-state-machine.md).

### Pagos independientes de la pasarela
MercadoPago está detrás de una interfaz `IPaymentProvider`, y cada proveedor traduce sus propios estados a un enum normalizado. El flujo de reservas nunca depende de una pasarela en particular. Sumar Stripe u otro proveedor es escribir una implementación y registrarla.

### Seguridad
- JWT en **cookies httpOnly** (sin tokens en `localStorage`), Google OAuth 2.0 con Passport.js
- Autorización por roles (`BASIC` / `ADMIN`) en todos los endpoints de administración
- Las credenciales de pasarela de cada tenant se guardan **encriptadas con AES-256-GCM**
- OAuth de MercadoPago con un parámetro **`state` firmado**, y refresh automático del token con compare-and-swap, para que dos requests no puedan consumir el mismo refresh token de un solo uso
- Verificación de firma de los webhooks y chequeo del tenant en cada notificación de pago

### Arquitectura en capas
```
presentation/   Rutas de Express + controllers livianos
domain/         Modelos e interfaces de repositorios / proveedores (sin implementación)
repositories/   Implementaciones SQL de esas interfaces
infrastructure/ Conexión a la base, pasarelas de pago, raíz de inyección de dependencias
middlewares/    Resolución de tenant, conexión a la base por request, autorización
```
Todo acceso a la base pasa por una interfaz de repositorio, así la lógica de negocio se puede testear sin una base real.

### Tests
Más de 20 suites de Jest:
- **Tests unitarios**: precios y descuentos, cálculo de la seña, validaciones de reserva (superposiciones, anticipación, turnos pasados), transiciones de estado de pago, resolución de tenant, autorización, firma del `state` de OAuth
- **Tests de integración contra una base PostgreSQL real**, incluidos **tests de concurrencia** que disparan un webhook y una reconciliación al mismo tiempo y verifican que la reserva se confirme una sola vez

### Migraciones de base de datos
Un runner de migraciones propio (`npm run migrate`) aplica migraciones SQL versionadas en el schema de cada tenant y registra las aplicadas en una tabla `schema_migrations`.

---

## Stack

| | |
|---|---|
| Runtime | Node.js, TypeScript, Express 5 |
| Base de datos | PostgreSQL (`pg`, sin ORM: SQL escrito a mano), hosteada en Neon |
| Autenticación | Passport.js (JWT, Local, Google OAuth 2.0), bcrypt |
| Pagos | SDK de MercadoPago (Checkout Pro + OAuth) |
| Email | Resend (recuperación de contraseña) |
| Tests | Jest, ts-jest, Supertest, nock, MSW |
| Deploy | Render |

---

## Correrlo en local

**Requisitos:** Node.js 20+, PostgreSQL 14+

```bash
npm install

# Crear un .env con al menos:
#   DATABASE_URL, PORT, CORS_ORIGIN, ENCRYPTION_KEY (64 caracteres hex),
#   TENANT_HOST_MAP (ej. localhost=mi_tenant),
#   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_CALLBACK_URL

# Crear el schema de un tenant con todas las tablas, índices y datos iniciales
node src/config/dbinit.js mi_tenant

# Cargar el perfil y las reglas de negocio del complejo
npx ts-node src/config/setupTenantProfile.ts mi_tenant "Mi Complejo" "" "" "" \
  "America/Argentina/Buenos_Aires" "http://localhost:5173" 60 30 24 50

npm run dev          # API en http://localhost:3001
npx jest --runInBand # correr los tests
```

---

## Documentación

| Documento | Qué cubre |
|---|---|
| [docs/payment-state-machine.md](docs/payment-state-machine.md) | Cómo se mueven juntos los estados de reserva y de pago: creación del checkout, reintentos, webhooks, reconciliación lazy y los controles de idempotencia que los mantienen consistentes |
| [docs/alta-de-tenant.md](docs/alta-de-tenant.md) | Guía para dar de alta un cliente nuevo: schema de la base, variables de entorno, dominio, pasarela de pago, usuario admin y prueba de punta a punta |

---

## Autor

**Federico Rojo**. Diseñé y desarrollé este proyecto de punta a punta: producto, modelo de datos, backend, frontend y deploy.
