-- MercadoPago OAuth (Connect) support: per-tenant tokens obtained via OAuth
-- expire and rotate, unlike manually-pasted static tokens.
-- mp_token_expires_at stays NULL for legacy static tokens (never refreshed).
ALTER TABLE "TenantPaymentConfig"
  ADD COLUMN IF NOT EXISTS mp_refresh_token    TEXT,
  ADD COLUMN IF NOT EXISTS mp_user_id          TEXT,
  ADD COLUMN IF NOT EXISTS mp_public_key       TEXT,
  ADD COLUMN IF NOT EXISTS mp_token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS live_mode           BOOLEAN;
