# WhatsApp Booking QA Checklist

## Environment Setup
1. Set `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`.
2. Set WhatsApp display timezone config:
   - `WHATSAPP_DEFAULT_TIMEZONE=America/Argentina/Buenos_Aires` (or desired IANA timezone)
   - optional `TENANT_WHATSAPP_TIMEZONE_MAP=tenant=IANA/timezone,...`
3. If using multiple tenants, verify each tenant key in `TENANT_WHATSAPP_TIMEZONE_MAP` matches resolved tenant ids.
4. Set `TENANT_WHATSAPP_PHONE_MAP` with valid `phone_number_id=tenant` mappings.
5. Set rollout with either:
   - `WHATSAPP_ROLLOUT_STAGE=booking-enabled|dry-run|parse-only`
   - or `TENANT_WHATSAPP_ROLLOUT_MAP=tenant=stage,...`
6. Optional: set `WHATSAPP_OUTBOUND_MODE=interactive` to test list/buttons.

## Parse-Only Stage
1. Configure tenant stage to `parse-only`.
2. Send inbound text message to webhook.
3. Expect webhook response `rolloutStage=parse-only`.
4. Expect no reservation creation in DB.
5. Expect no WhatsApp identity claim for sender.

## Dry-Run Stage
1. Configure tenant stage to `dry-run`.
2. Complete full scripted flow (field type -> duration -> slot -> confirm).
3. Expect confirmation message indicating simulation.
4. Expect no reservation inserted in `Reservation` table.
5. Verify session context contains `lastReservationStatus=SIMULATED`.

## Booking-Enabled Stage
1. Configure tenant stage to `booking-enabled`.
2. Complete full scripted flow and confirm with YES.
3. Verify reservation is created with:
   - `status=PENDING`
   - `source=WHATSAPP`
4. Verify reservation appears in:
   - admin schedule API
   - client reservation list API

## Idempotency and Reliability
1. Re-send same webhook payload with same `messages[].id`.
2. Verify second response increments `duplicateMessages` and does not re-process transition.
3. Verify no duplicate reservation is inserted.
4. Temporarily force outbound send failure and confirm:
   - webhook still returns `200`
   - `outboundFailures` increments
   - message id appears in `failedMessageIds`

## Interactive Mode
1. Set `WHATSAPP_OUTBOUND_MODE=interactive`.
2. Reach slot-selection state and confirm list message is sent.
3. Reach confirmation state and confirm YES/NO buttons are sent.
4. Reply using list/button interactive payload; verify parser continues flow correctly.

## Timezone Rendering
1. Configure `WHATSAPP_DEFAULT_TIMEZONE` and restart backend.
2. Trigger slot selection and confirm WhatsApp list/confirmation times match tenant local time (not raw UTC).
3. If using `TENANT_WHATSAPP_TIMEZONE_MAP`, verify different tenants render different local times for the same UTC slot instant.
4. Validate DB values in `Availability` and `Reservation` remain UTC instants (`TIMESTAMPTZ`) while message rendering is localized.

## Admin Operations
1. Confirm admin can see WhatsApp-created bookings as `PENDING`.
2. Confirm admin can update/cancel using existing workflow.
3. Verify booking source is visible in schedule payload (`reservation.source`).
