# Payment State Machine

This document describes the expected behavior of the reservation/payment flow:
`createReservation`, `retryPayment`, `reconcileIfExpired`, `handlePaymentWebhook`,
and `resolveInternalPaymentRecord`. It is the reference for how `Reservation.status`
and `Payment.status` are supposed to transition together. Keep it in sync whenever
the flow changes — this is the single source of truth for the state machine, code
comments should point back here rather than re-explaining it.

> **Gateway-agnostic since `feature/desacoplar_payments`**: nothing in this flow
> branches on MercadoPago anymore. Providers implement `IPaymentProvider`
> (`src/domain/payment/IPaymentProvider.ts`) and translate their own status
> vocabulary into `ProviderPaymentStatusEnum`; the state machine below only ever
> sees the normalized statuses. Gateways are built via
> `src/infrastructure/payment/paymentProviderRegistry.ts`.

## Enums (`src/domain/models/models.ts` + `src/domain/payment/IPaymentProvider.ts`)

```
ReservationStatusEnum:      PENDING | CONFIRMED | CANCELLED | NO_SHOW | ATTENDED
PaymentStatusEnum:          PENDING | PROCESSING | PAID | FAILED | REFUNDED | CANCELLED
PaymentTypeEnum:            DEPOSIT | REMAINING
PaymentMethodId:            CASH = 1, ONLINE = 2
PaymentProviderEnum:        MERCADO_PAGO = 'mercadopago'   (mirrors DB type payment_provider_enum)
ProviderPaymentStatusEnum:  APPROVED | PENDING | IN_PROCESS | REJECTED | CANCELLED | REFUNDED | UNKNOWN
```

`ProviderPaymentStatusEnum` is what a provider's `verifyPayment` /
`findPaymentByExternalReference` return (with the gateway's original string kept
in `rawStatus`, for logging only). For MercadoPago the mapping is 1:1
(`approved`→`APPROVED`, `in_process`→`IN_PROCESS`, ...); anything unmapped
becomes `UNKNOWN` and is treated as terminal.

## Key constants

- `PROCESSING_TTL_MS = 20 * 60 * 1000` (20 min) — how long a `PROCESSING` payment
  is allowed to sit without a resolution before it's considered expired.
  Defined once, exported from `src/utils/reconciliation.ts` and imported by
  `handleProcessingPaymentRetry` in `reservationController.ts` (it used to be
  duplicated in both files — no longer).
- `PENDING_RESERVATION_TIMEOUT_MINUTES` (env, default 15 min) — separate lazy-purge
  window for reservations that never even got a `PENDING` payment moving, used in
  `getBookedIntervalsByFieldAndRange` (`reservationController.ts`).
- `deposit_percentage` (`TenantBusinessConfig`) drives `calculateDepositAmount`
  (`src/utils/depositUtils.ts`).

---

## 1. `createReservation`
`src/presentation/controllers/reservationController.ts`, deposit creation in
`src/utils/depositUtils.ts` (`createDepositPayment`).

1. Reservation created as `{status: PENDING, source: WEB}`.
2. If `finalPrice <= 0`, no payment is created at all (free reservation path).
3. Otherwise a `Payment` row is created `{status: PENDING, type: DEPOSIT,
   method_id: ONLINE, provider: <active gateway>}`.
4. A hosted checkout is requested from the active gateway (`createCheckout`).
   - **Success** → payment transitions to `PROCESSING` (`processing_started_at`,
     `provider_checkout_id`, `provider_checkout_url` set). Response includes `checkoutUrl`.
   - **Failure** (gateway API throws) → payment stays `PENDING` (no checkout),
     reservation stays `PENDING`. Recoverable later via `retryPayment`.

State after `createReservation`:
| Outcome | Reservation | Payment |
|---|---|---|
| Checkout created | `PENDING` | `PROCESSING`, `provider_checkout_id`/`provider_checkout_url` set |
| Checkout NOT created (gateway error) | `PENDING` | `PENDING` |

---

## 2. `retryPayment`
`src/presentation/controllers/reservationController.ts`
(+ helpers `handleProcessingPaymentRetry`, `handlePendingPaymentRetry`)

- `reservation.status !== PENDING` → 410, no state change ("ya no está disponible").
- `reservation.status === PENDING`, look at the DEPOSIT payment (must be `PENDING` or
  `PROCESSING`, else 404 "no hay pago pendiente"):
  - **payment `PENDING`** → create a gateway checkout, then atomically claim the
    payment row (`claimPendingPaymentForProcessing`, `WHERE status='PENDING'`) to
    avoid a race where two concurrent retries both create checkouts. Winner →
    `PROCESSING` with new `provider_checkout_url`; loser just re-reads and returns
    the winner's checkout URL.
  - **payment `PROCESSING`**:
    - not yet expired (`now - processing_started_at < TTL`) → return existing
      `provider_checkout_url` unchanged (idempotent, no new gateway call).
    - expired → delegate to `reconcileIfExpired`:
      - reconciled to `PAID` → respond "El pago ya fue completado."
      - reconciled to `CANCELLED`/`FAILED` → 409 "cancelada por inactividad".
      - still `PROCESSING` (gateway says PENDING/IN_PROCESS, TTL extended) →
        return new `provider_checkout_url` (as `checkoutUrl`).

⚠️ Known gap: if `reconcileIfExpired` returns the payment unchanged because the
gateway query itself errored (network failure), `handleProcessingPaymentRetry`
has no branch for "still PROCESSING but TTL not actually extended" vs "TTL
extended" — both look like `PROCESSING`, so it's returned as if extended.
Functionally fine (client can retry again), just don't assume "PROCESSING
returned" means the TTL was genuinely pushed out.

---

## 3. `reconcileIfExpired`
`src/utils/reconciliation.ts` (+ helpers `isProcessingExpired`,
`cancelPaymentAndReservation`, `handleApprovedPayment`, `handlePendingPayment`,
`synchronizeWithProviderStatus`)

Only acts on payments currently `PROCESSING` **and** expired
(`processing_started_at` null counts as expired). Otherwise no-op, returns payment
unchanged.

If no `paymentProvider` configured for the tenant → straight to cancel
(`PROCESSING_TTL_EXPIRED_NO_PROVIDER`). Otherwise queries the gateway by external
reference (`payment.id`) and dispatches on the normalized status:

| Gateway status | Payment → | Reservation → | Notes |
|---|---|---|---|
| not found at the gateway | `CANCELLED` | `CANCELLED` (only if still `PENDING`) | reason `PROCESSING_TTL_EXPIRED_NO_PROVIDER_PAYMENT` |
| `APPROVED` | `PAID` (+`paid_at`) | `CONFIRMED` via `confirmIfPending` (atomic `WHERE status='PENDING'`) | if `final_price - amount > 0`, creates a new `REMAINING` payment `{status: PENDING, method_id: CASH}` |
| `REJECTED` | `CANCELLED` | `CANCELLED` | reason `PROVIDER_REJECTED` — **note:** despite the name, the payment status set is `CANCELLED`, not `FAILED` |
| `CANCELLED` | `CANCELLED` | `CANCELLED` | reason `PROVIDER_CANCELLED` |
| `PENDING` / `IN_PROCESS` | stays `PROCESSING` | unchanged | `processing_started_at` refreshed (TTL extended) |
| any other/`UNKNOWN` | `CANCELLED` | `CANCELLED` | reason `UNKNOWN_PROVIDER_STATUS_<rawStatus>` |
| gateway query throws (network/API error) | unchanged (`PROCESSING`) | unchanged | caught + logged, left for a later retry |

⚠️ `cancelPaymentAndReservation` **always** sets `PaymentStatusEnum.CANCELLED`,
never `FAILED`, regardless of the reason string. If you need to distinguish
"rejected by the gateway" from "expired/unknown" in the UI, use the logged
reason, not `payment.status`.

Also exports `reconcilePaymentsList` (batch wrapper, used when listing
reservations/payments — lazily reconciles stale ones on read).

---

## 4. `handlePaymentWebhook`
`src/presentation/controllers/paymentController.ts`
(dispatch via `handlePaymentStatusChange` →
`handleApprovedPayment`, `handleRejectedPayment`,
`handleCancelledPayment`, `handleProcessingPayment`,
`handleUnhandledPaymentStatus`)

Routes (mounted in `noTenantResolvedRouter.ts`, before tenant resolution):
- `POST /payment/webhook/:provider/:tenant` — canonical; the gateway's
  `notification_url` points here.
- `POST /payment/webhook/:tenant` — legacy alias from before multi-gateway
  support; resolves to `mercadopago`. Kept because in-flight payments carry it
  as their notification URL.

Bypasses normal tenant-resolution middleware — tenant and provider come from the
URL path (tenant validated against `/^[a-z0-9_]{1,63}$/`, provider against the
registry), DB client is opened manually with `search_path` set to that tenant's
schema, reading that provider's row from `TenantPaymentProviderConfig`.

Signature verification (`verifyWebhookSignature`) and notification parsing
(`parseWebhookNotification` → process/ignore/invalid) are **delegated to the
provider** — the controller never looks inside gateway-specific headers or
bodies. It then fetches the real status from the gateway (`verifyPayment`) and
validates the external reference's tenant matches the URL tenant (400 "Tenant
mismatch" otherwise).

Calls `resolveInternalPaymentRecord` first (see §5) — if it returns `null`/`false`,
responds 200 "OK" and stops.

Otherwise, dispatch on the normalized status:

| Gateway status | Payment → | Reservation → | Notes |
|---|---|---|---|
| `APPROVED`, reservation was `PENDING` | `PAID`+`paid_at` | `CONFIRMED` via `confirmIfPending` | creates `REMAINING` payment if balance > 0, same as reconcile path |
| `APPROVED`, reservation was `CANCELLED` (race with lazy reconcile) | `PAID` | re-opens to `CONFIRMED` **only if slot still free** | checks `getBookedIntervalsByFieldAndRange`; relies on DB exclusion constraint `excl_reservation_no_overlap` as a last-resort guard. If slot is taken, or the guard fires, logs a `CRITICAL` error — **money was captured but no reservation exists; requires manual refund.** This is the one true "alguien pagó y no tiene la reserva" case. |
| `REJECTED` | `FAILED` | `CANCELLED` (if was `PENDING`), reason `PAYMENT_REJECTED` | |
| `CANCELLED` | `CANCELLED` | `CANCELLED` (if was `PENDING`), reason `PAYMENT_CANCELLED` | |
| `PENDING` / `IN_PROCESS` | stays/returns to `PROCESSING` | unchanged | `processing_started_at` refreshed |
| other/`UNKNOWN` | unchanged | unchanged | just logged |

Note the asymmetry with `reconcileIfExpired`: the **webhook** path sets `FAILED`
on rejection, while the **reconcile** path sets `CANCELLED` for the same
`REJECTED` status. This is intentional-by-accident (different helper functions) —
be aware of it if you're writing code that branches on `payment.status`.

Always responds 200 "OK" for any handled/ignored case so the gateway doesn't
retry needlessly; unexpected exceptions fall through to `next(err)`.

---

## 5. `resolveInternalPaymentRecord`
`src/presentation/controllers/paymentController.ts`

Given the provider's `ProviderPaymentStatus` (with `externalReference` =
`tenant:paymentId`), resolves it to a local `Payment` row, or a sentinel telling
the caller to ignore:

| Local payment state | Return | Meaning |
|---|---|---|
| not parseable / not found in DB | `null` | ignore, log warning |
| `PAID` already | `false` | duplicate webhook, ignore |
| `FAILED` / `CANCELLED` / `REFUNDED`, gateway now says `APPROVED` | `paymentRecord` | late-approval race (e.g. lazy reconcile cancelled it first) — let the webhook process it as approved anyway |
| `FAILED` / `CANCELLED` / `REFUNDED`, gateway says anything else | `false` | already terminal, ignore |
| `PENDING` / `PROCESSING` | `paymentRecord` | normal processing |

Callers treat `null` and `false` identically (200 "OK", no-op) — the distinction
only matters for log message semantics.

---

## Cross-cutting gotchas worth remembering

1. **`CANCELLED` vs `FAILED` inconsistency** between `reconcileIfExpired`
   (always `CANCELLED`) and the webhook's `handleRejectedPayment` (`FAILED`) for
   what is logically the same `REJECTED` gateway status.
2. **Idempotency guards to preserve** if touching this code:
   - `claimPendingPaymentForProcessing` (SQL `WHERE status='PENDING'`) prevents
     duplicate gateway checkouts from concurrent retries.
   - `confirmIfPending` (SQL `WHERE status='PENDING'`) prevents double-confirming
     a reservation from a race between the webhook and lazy reconciliation.
   - `excl_reservation_no_overlap` DB exclusion constraint is the last line of
     defense against double-booking a slot when re-opening a `CANCELLED`
     reservation after a late `APPROVED` webhook.
   - The token-refresh compare-and-swap in `src/utils/providerTokenRefresh.ts`
     (`WHERE id = $ AND refresh_token = $`) prevents two concurrent requests from
     both consuming a single-use OAuth refresh token.
3. **The one true "critical" error case**: the gateway webhook says `APPROVED`
   for a reservation that's `CANCELLED` and the slot is now occupied by someone
   else. Money was captured, no reservation exists — this is logged as `CRITICAL`
   and needs a manual refund; there is no automatic recovery.
4. **Adding a new gateway** touches only: `payment_provider_enum` (DB) +
   `PaymentProviderEnum` (TS), a new `IPaymentProvider` implementation, its entry
   in `paymentProviderRegistry.ts`, and an OAuth callback route if it uses OAuth.
   Nothing in this document's flow changes.
