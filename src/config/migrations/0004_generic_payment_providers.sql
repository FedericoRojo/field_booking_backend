-- Makes the payment layer gateway-agnostic so a second provider (e.g. Modo) can
-- be added without touching the schema again.
--
--   "TenantPaymentConfig"  (single MercadoPago row, mp_* columns)
--        becomes
--   "TenantPaymentProviderConfig"  (one row per gateway, generic column names)
--
--   "Payment".mp_preference_id / mp_init_point
--        become
--   "Payment".provider_checkout_id / provider_checkout_url (+ provider)
--
-- Encrypted values are copied verbatim — nothing is re-encrypted, so ENCRYPTION_KEY
-- does not need to be available when running this.
--
-- Run against a tenant schema:
--   psql "$DATABASE_URL" -c 'SET search_path TO "<tenant>", public' -f 0004_generic_payment_providers.sql
-- Idempotent: safe to re-run.

BEGIN;

-- 1. The gateway enum. Adding a gateway later is `ALTER TYPE ... ADD VALUE 'modo'`.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'payment_provider_enum' AND n.nspname = current_schema()
  ) THEN
    CREATE TYPE payment_provider_enum AS ENUM ('mercadopago');
  END IF;
END $$;

-- 2. The new per-gateway config table.
CREATE TABLE IF NOT EXISTS "TenantPaymentProviderConfig" (
  id                SERIAL PRIMARY KEY,
  provider          payment_provider_enum NOT NULL UNIQUE,
  access_token      TEXT,                      -- encrypted at rest
  refresh_token     TEXT,                      -- encrypted at rest
  webhook_secret    TEXT NOT NULL DEFAULT '',  -- encrypted at rest
  public_key        TEXT,
  account_id        TEXT,                      -- gateway-side account/seller id
  token_expires_at  TIMESTAMPTZ,               -- NULL = static legacy token, never refreshed
  live_mode         BOOLEAN,
  frontend_url      TEXT NOT NULL DEFAULT 'http://localhost:5173',
  backend_url       TEXT NOT NULL DEFAULT 'http://localhost:3001',
  is_active         BOOLEAN NOT NULL DEFAULT false,
  extra             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A tenant may have several gateways configured but only one taking payments.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_provider_single_active
  ON "TenantPaymentProviderConfig" (is_active) WHERE is_active;

-- 3. Carry the existing MercadoPago credentials over, ciphertext untouched.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'TenantPaymentConfig'
  ) THEN
    INSERT INTO "TenantPaymentProviderConfig" (
      provider, access_token, refresh_token, webhook_secret, public_key,
      account_id, token_expires_at, live_mode, frontend_url, backend_url,
      is_active, created_at, updated_at
    )
    SELECT
      'mercadopago'::payment_provider_enum,
      mp_access_token,
      mp_refresh_token,
      COALESCE(mp_webhook_secret, ''),
      mp_public_key,
      mp_user_id,
      mp_token_expires_at,
      live_mode,
      frontend_url,
      backend_url,
      is_active,
      created_at,
      updated_at
    FROM "TenantPaymentConfig"
    ORDER BY id
    LIMIT 1
    ON CONFLICT (provider) DO NOTHING;
  END IF;
END $$;

-- 4. Payment: generic checkout columns + which gateway handled the payment.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'Payment' AND column_name = 'mp_preference_id'
  ) THEN
    ALTER TABLE "Payment" RENAME COLUMN mp_preference_id TO provider_checkout_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'Payment' AND column_name = 'mp_init_point'
  ) THEN
    ALTER TABLE "Payment" RENAME COLUMN mp_init_point TO provider_checkout_url;
  END IF;
END $$;

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS provider_checkout_id  TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS provider_checkout_url TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS provider payment_provider_enum;

-- Every online payment so far went through MercadoPago. Cash payments keep provider NULL.
UPDATE "Payment"
   SET provider = 'mercadopago'::payment_provider_enum
 WHERE provider IS NULL AND method_id = 2;

-- 5. The online payment method stops naming a specific gateway.
UPDATE "PaymentMethod"
   SET name = 'online', display_name = 'Pago online'
 WHERE id = 2 AND name = 'mercadopago';

-- 6. The old table is fully superseded.
DROP TABLE IF EXISTS "TenantPaymentConfig";

COMMIT;
