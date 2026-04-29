# WhatsApp Booking Support Playbook

## Purpose
Operational guide for WhatsApp booking incidents and support requests.

## Key Signals
1. Webhook response counters:
   - `processedMessages`
   - `duplicateMessages`
   - `outboundFailures`
   - `processingErrors`
   - `failedMessageIds`
   - `rolloutStage`
2. Reservation data markers:
   - `status=PENDING`
   - `source=WHATSAPP`

## Incident Triage
1. Identify tenant and phone number involved.
2. Confirm tenant mapping in `TENANT_WHATSAPP_PHONE_MAP`.
3. Confirm tenant timezone rendering config:
   - `TENANT_WHATSAPP_TIMEZONE_MAP`
   - fallback `WHATSAPP_DEFAULT_TIMEZONE`
4. Confirm rollout stage for tenant:
   - `TENANT_WHATSAPP_ROLLOUT_MAP`
   - fallback `WHATSAPP_ROLLOUT_STAGE`
5. Check whether issue is parse-only/dry-run expectation mismatch or real booking failure.

## Common Cases
### 1. User says "I confirmed but no reservation"
1. Check webhook counters for `outboundFailures` and `processingErrors`.
2. Check `Reservation` table for same user/time interval.
3. If rollout stage is `dry-run`, explain simulation mode and switch to booking-enabled if approved.
4. If booking-enabled and no reservation exists, ask user to retry and capture message id.

### 2. Duplicate bookings concern
1. Verify duplicate inbound message IDs.
2. Confirm `duplicateMessages` increments on replay.
3. Validate only one reservation row exists for same interval/user/field.

### 3. No tenant resolution
1. Verify incoming `metadata.phone_number_id`.
2. Confirm `TENANT_WHATSAPP_PHONE_MAP` contains that id.
3. Confirm webhook route path matches tenant resolution logic.

### 4. Outbound failures
1. Validate `WHATSAPP_ACCESS_TOKEN` or `WHATSAPP_PHONE_TOKEN_MAP`.
2. Validate phone number id and API version.
3. Check provider error message in logs (`outbound_send_failed`).
4. Recover by re-engaging user manually; ask for latest desired slot and confirm in admin panel if needed.

### 5. Time shown in WhatsApp does not match expected local time
1. Confirm resolved tenant (`tenant` and `tenantResolutionSource`) in webhook logs.
2. Verify timezone settings:
   - `TENANT_WHATSAPP_TIMEZONE_MAP=tenant=IANA/timezone`
   - fallback `WHATSAPP_DEFAULT_TIMEZONE`
3. Validate timezone identifier is a valid IANA value (e.g. `America/Argentina/Buenos_Aires`).
4. Confirm backend was restarted after env changes.
5. If still mismatched, capture one slot ISO timestamp and compare rendered WhatsApp text against that instant in the configured timezone.

## Session Reset Procedure
1. If flow gets stuck, expire/reset session for client phone:
   - delete row in `WhatsAppConversationSession` for `client_phone`
2. Ask user to send a new message ("hi") to restart deterministic flow.

## Safe Rollout Procedure
1. Start new tenant in `parse-only`.
2. Move to `dry-run` after parser and transition checks pass.
3. Move to `booking-enabled` after DB visibility and admin workflow verification.
4. Keep fallback path documented to return tenant to `dry-run` on incidents.

## Escalation Data to Collect
1. Tenant
2. Client phone
3. Inbound message id(s)
4. Approximate timestamp UTC
5. Webhook response counters
6. Reservation ids created (if any)
7. Current rollout stage
