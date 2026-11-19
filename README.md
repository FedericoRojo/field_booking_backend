# Field Booking — Backend API

A multi-tenant booking platform for sports complexes (5-a-side football, padel, etc.). Players book a time slot on the web and pay a deposit online. The complex owner manages fields, schedules, prices and payments from an admin panel.

This repository is the **REST API**. The web client lives in [field_booking_frontend](https://github.com/FedericoRojo/field_booking_frontend).

> **Status:** MVP in production, being refined before onboarding the first paying client.

## Demo

End-to-end booking: slot availability, deposit payment through MercadoPago, and confirmation via webhook

https://github.com/user-attachments/assets/40533a6c-3d42-4a42-a39c-72d62f3a1c67

The admin panel demo is in the [frontend README](https://github.com/FedericoRojo/field_booking_frontend#demo).

---

## What it does

**For players**
- Browse free slots per field and duration, with discounts by day and time applied automatically
- Book and pay a deposit through MercadoPago Checkout
- Sign up with email/password or Google, and recover the password by email
- See and cancel their own bookings, within the complex's cancellation rules

**For the complex owner (admin)**
- Daily schedule grid with the status of every booking
- Manual bookings for phone or WhatsApp customers, including recurring weekly bookings
- Manage field types, fields, prices per duration, opening hours and discount rules
- Business rules: deposit %, minimum and maximum booking lead time, cancellation window
- Connect their own MercadoPago account with one click (OAuth)
- Metrics: bookings and revenue by payment method

---

## Technical highlights

### Multi-tenant SaaS on a single deployment
One backend and one database serve every client. Each complex gets its **own PostgreSQL schema**. A middleware resolves the tenant from the request's domain and sets `search_path` for that request, so the data of one complex can't leak into another. Adding a new client needs no code changes: just a new schema, an environment variable and a domain. The full onboarding runbook (in Spanish) is in [docs/alta-de-tenant.md](docs/alta-de-tenant.md).

### A payment flow that holds up under real-world failures
Online payments fail in messy ways: users close the tab, webhooks arrive late or twice, the gateway API times out. The reservation/payment flow is an explicit **state machine** (`PENDING → PROCESSING → PAID / CANCELLED / FAILED`) with:
- **Idempotent webhooks**: duplicate notifications are detected and ignored.
- **Lazy reconciliation**: payments stuck in `PROCESSING` past a TTL are checked against the gateway the next time they're read, so no background cron is needed.
- **Atomic, race-safe updates**: conditional SQL updates (`WHERE status = 'PENDING'`) stop a webhook and a reconciliation from both confirming the same booking, and stop two concurrent retries from creating two checkouts.
- **No double booking, guaranteed by the database**: a PostgreSQL `EXCLUDE USING gist` constraint rejects overlapping reservations on the same field, even if the application logic has a bug.

Every transition, race condition and edge case is documented in [docs/payment-state-machine.md](docs/payment-state-machine.md).

### Gateway-agnostic payments
MercadoPago sits behind an `IPaymentProvider` interface, and the provider translates its own statuses into a normalized enum. The booking flow never branches on a specific gateway. Adding Stripe or another provider means writing one implementation and registering it.

### Security
- JWT in **httpOnly cookies** (no tokens in `localStorage`), Google OAuth 2.0 via Passport.js
- Role-based authorization (`BASIC` / `ADMIN`) on every admin endpoint
- Each tenant's gateway credentials are **encrypted at rest with AES-256-GCM**
- MercadoPago OAuth with a **signed `state`** parameter, plus automatic token refresh using a compare-and-swap, so two requests can't both consume a single-use refresh token
- Webhook signature verification and a tenant check on every payment notification

### Clean, layered architecture
```
presentation/   Express routes + thin controllers
domain/         Models and repository / provider interfaces (no implementation)
repositories/   SQL implementations of those interfaces
infrastructure/ DB connection, payment gateways, dependency-injection root
middlewares/    Tenant resolution, per-request DB connection, authorization
```
Every database access goes through a repository interface, so business logic can be tested without a real database.

### Testing
More than 20 Jest test suites:
- **Unit tests**: pricing and discounts, deposit calculation, booking validations (overlaps, lead time, past slots), payment state transitions, tenant resolution, authorization, OAuth `state` signing
- **Integration tests against a real PostgreSQL database**, including **concurrency tests** that fire a webhook and a reconciliation at the same moment and check that the booking is confirmed exactly once

### Database migrations
A small migration runner (`npm run migrate`) applies versioned SQL migrations to every tenant schema and records the applied ones in a `schema_migrations` table.

---

## Tech stack

| | |
|---|---|
| Runtime | Node.js, TypeScript, Express 5 |
| Database | PostgreSQL (`pg`, no ORM: hand-written SQL), hosted on Neon |
| Auth | Passport.js (JWT, Local, Google OAuth 2.0), bcrypt |
| Payments | MercadoPago SDK (Checkout Pro + OAuth) |
| Email | Resend (password reset) |
| Testing | Jest, ts-jest, Supertest, nock, MSW |
| Deployment | Render |

---

## Running locally

**Requirements:** Node.js 20+, PostgreSQL 14+

```bash
npm install

# Create a .env with at least:
#   DATABASE_URL, PORT, CORS_ORIGIN, ENCRYPTION_KEY (64 hex chars),
#   TENANT_HOST_MAP (e.g. localhost=my_tenant),
#   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_CALLBACK_URL

# Create a tenant schema with all tables, indexes and seed data
node src/config/dbinit.js my_tenant

# Load the complex's profile and business rules
npx ts-node src/config/setupTenantProfile.ts my_tenant "My Complex" "" "" "" \
  "America/Argentina/Buenos_Aires" "http://localhost:5173" 60 30 24 50

npm run dev          # API at http://localhost:3001
npx jest --runInBand # run the test suite
```

---

## Documentation

| Document | What it covers |
|---|---|
| [docs/payment-state-machine.md](docs/payment-state-machine.md) | How reservation and payment statuses move together: checkout creation, retries, webhooks, lazy reconciliation, and the idempotency guards that keep them consistent |
| [docs/alta-de-tenant.md](docs/alta-de-tenant.md) | Runbook (Spanish) for onboarding a new client: DB schema, environment variables, domain, payment gateway, admin user, smoke test |

---

## Author

**Federico Rojo**. I designed and built this project end to end: product, data model, backend, frontend and deployment.
