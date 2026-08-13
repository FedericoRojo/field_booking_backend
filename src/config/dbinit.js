const { Client } = require("pg");
require("dotenv").config();

const SQL = `
CREATE TYPE role_enum AS ENUM ('BASIC', 'ADMIN');
CREATE TYPE reservation_status_enum AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'NO_SHOW', 'ATTENDED');
CREATE TYPE payment_status AS ENUM ('PENDING', 'PROCESSING', 'PAID', 'FAILED', 'REFUNDED', 'CANCELLED');
CREATE TYPE payment_type_enum AS ENUM ('deposit', 'remaining');
-- Payment gateways the app knows how to talk to. Adding one (e.g. 'modo') means
-- extending this type and registering a provider in paymentProviderRegistry.ts.
CREATE TYPE payment_provider_enum AS ENUM ('mercadopago');

CREATE TABLE "User" (
  id            SERIAL PRIMARY KEY,
  role_id       role_enum NOT NULL DEFAULT 'BASIC',
  name          TEXT NOT NULL,
  phone         VARCHAR(20) CHECK (phone IS NULL OR phone ~ '^[0-9]{8,20}$'),
  email         TEXT UNIQUE NOT NULL,
  is_reliable   BOOLEAN DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE "AuthProvider" (
  id   SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL  -- 'google', 'facebook', 'github'
);
 
CREATE TABLE "ExternalAuth" (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  provider_id      INTEGER NOT NULL REFERENCES "AuthProvider"(id) ON DELETE CASCADE,
  provider_user_id TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider_id),
  UNIQUE (provider_id, provider_user_id)
);

CREATE TABLE "LocalAuth" (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL UNIQUE REFERENCES "User"(id) ON DELETE CASCADE,
  password_hash  TEXT NOT NULL,
  password_salt  TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE "FieldType" (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE "FieldTypeDurationPrice" (
  id SERIAL PRIMARY KEY,
  field_type_id INTEGER NOT NULL REFERENCES "FieldType"(id) ON DELETE CASCADE,
  slot_duration_minutes INTEGER NOT NULL CHECK (slot_duration_minutes > 0),
  price_per_slot NUMERIC(10,2) NOT NULL CHECK (price_per_slot >= 0),
  UNIQUE (field_type_id, slot_duration_minutes)
);

CREATE TABLE "PricingRule" (
  id SERIAL PRIMARY KEY,
  field_type_id INTEGER NOT NULL REFERENCES "FieldType"(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  discount_percentage NUMERIC(5,2) NOT NULL CHECK (discount_percentage >= 0 AND discount_percentage <= 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);


CREATE TABLE "Field" (
  id                     SERIAL PRIMARY KEY,
  name                   TEXT NOT NULL,
  field_type_id          INTEGER NOT NULL REFERENCES "FieldType"(id) ON DELETE CASCADE
);

CREATE TABLE "Availability" (
  id               SERIAL PRIMARY KEY,
  field_id         INTEGER NOT NULL REFERENCES "Field"(id) ON DELETE CASCADE,
  employee_id      INTEGER NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  start_datetime   TIMESTAMPTZ NOT NULL,
  end_datetime     TIMESTAMPTZ NOT NULL,
  recurring_rule   TEXT,
  is_deleted       BOOLEAN NOT NULL DEFAULT false,
  CHECK (end_datetime > start_datetime)
);

CREATE TABLE "Reservation" (
  id                        SERIAL PRIMARY KEY,
  user_id                   INTEGER REFERENCES "User"(id) ON DELETE CASCADE,
  field_id                  INTEGER NOT NULL REFERENCES "Field"(id) ON DELETE RESTRICT,
  availability_id           INTEGER NOT NULL REFERENCES "Availability"(id) ON DELETE RESTRICT,
  start_datetime            TIMESTAMPTZ NOT NULL,
  end_datetime              TIMESTAMPTZ NOT NULL,
  final_price               NUMERIC(10,2) NOT NULL CHECK (final_price >= 0),
  status                    reservation_status_enum NOT NULL DEFAULT 'PENDING',
  source                    TEXT NOT NULL DEFAULT 'WEB' CHECK (source IN ('WEB', 'MANUAL')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Cancellation info
  cancelled_by_user_id      INTEGER REFERENCES "User"(id) ON DELETE SET NULL,
  cancelled_at              TIMESTAMPTZ,
  cancellation_reason       TEXT,

  -- Attendance info
  attended BOOLEAN,
  CHECK (end_datetime > start_datetime)
);

-- Exclusion constraint: prevents overlapping active (non-CANCELLED) reservations on the same field.
-- This is the DB-level guard against race conditions where a webhook re-opens a cancelled
-- reservation while a new reservation is being created for the same slot.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Reservation"
  ADD CONSTRAINT excl_reservation_no_overlap
  EXCLUDE USING gist (
    field_id WITH =,
    tstzrange(start_datetime, end_datetime) WITH &&
  ) WHERE (status <> 'CANCELLED');

ALTER TABLE "Reservation"
  ADD CONSTRAINT chk_cancel_fields
  CHECK ((status = 'CANCELLED' AND cancelled_at IS NOT NULL)
     OR (status != 'CANCELLED' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL));

CREATE TABLE "GuestData" (
  id               SERIAL PRIMARY KEY,
  reservation_id   INTEGER NOT NULL UNIQUE REFERENCES "Reservation"(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  phone            VARCHAR(20) NOT NULL CHECK (phone ~ '^[0-9]{8,20}$')
);

-- One row per payment gateway the tenant has configured. Credentials are stored
-- with the same shape for every gateway (they are all OAuth2), so adding a new
-- one needs no migration; the "extra" column absorbs gateway-specific settings.
CREATE TABLE "TenantPaymentProviderConfig" (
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
CREATE UNIQUE INDEX ux_payment_provider_single_active
  ON "TenantPaymentProviderConfig" (is_active) WHERE is_active;

-- Singleton: exactamente una fila por tenant. El id fijo es lo que hace que el
-- "ON CONFLICT (id) DO UPDATE" de TenantProfileRepositorySQL realmente actualice
-- en lugar de insertar una fila nueva en cada guardado.
CREATE TABLE "TenantProfile" (
  id          INTEGER PRIMARY KEY DEFAULT 1
              CONSTRAINT chk_tenant_profile_singleton CHECK (id = 1),
  name        VARCHAR(100) NOT NULL,
  logo_url    TEXT,
  address     VARCHAR(255),
  phone       VARCHAR(30),
  timezone    VARCHAR(60) NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  frontend_url TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Singleton, igual que "TenantProfile".
CREATE TABLE "TenantBusinessConfig" (
  id                               INTEGER PRIMARY KEY DEFAULT 1
                                   CONSTRAINT chk_tenant_business_config_singleton CHECK (id = 1),
  min_booking_anticipation_minutes INTEGER NOT NULL DEFAULT 60,
  max_booking_anticipation_days    INTEGER NOT NULL DEFAULT 30,
  min_cancellation_hours           INTEGER NOT NULL DEFAULT 24,
  deposit_percentage               NUMERIC(5,2) NOT NULL,
  created_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE "PaymentMethod" (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,         -- ej: 'cash', 'online'
  display_name TEXT NOT NULL,        -- ej: 'Efectivo', 'Pago online'
  enabled BOOLEAN DEFAULT TRUE
);

CREATE TABLE "Payment" (
   id                  SERIAL PRIMARY KEY,
   reservation_id      INTEGER NOT NULL REFERENCES "Reservation"(id),
   amount              NUMERIC(8,2) NOT NULL,
   paid_at             TIMESTAMPTZ,
   method_id           INTEGER NOT NULL REFERENCES "PaymentMethod"(id),
   status              payment_status NOT NULL DEFAULT 'PENDING',
   external_reference  TEXT,
   type                payment_type_enum NOT NULL,
   processing_started_at TIMESTAMPTZ,
   -- Which gateway is handling this payment. NULL for cash payments.
   provider              payment_provider_enum,
   provider_checkout_id  TEXT,
   provider_checkout_url TEXT
);


CREATE INDEX idx_user_email ON "User"(email);
CREATE UNIQUE INDEX ux_user_email_lower ON "User"(LOWER(email));
CREATE UNIQUE INDEX ux_user_phone ON "User"(phone) WHERE phone IS NOT NULL;
CREATE INDEX idx_reservation_field_interval ON "Reservation"(field_id, start_datetime, end_datetime);
CREATE INDEX idx_reservation_user ON "Reservation"(user_id);

-- Payment methods are gateway-agnostic: 'online' covers whichever provider the
-- tenant has active (see "TenantPaymentProviderConfig").
INSERT INTO "PaymentMethod" (id, name, display_name, enabled) VALUES
  (1, 'cash', 'Efectivo', true),
  (2, 'online', 'Pago online', true)
ON CONFLICT (id) DO NOTHING;
`;

async function main() {
  const tenant = process.argv[2];
  if (!tenant) {
    console.error("Error: Tenant name is required. Usage: node dbinit.js <tenant_name>");
    process.exit(1);
  }

  console.log("Seeding database...");
  const client = new Client({
    connectionString: process.env.DATABASE_URL || `postgresql://${process.env.DB_USER}:${process.env.DB_PASSWORD}@${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_DATABASE}`,
  });
  await client.connect();

  console.log(`Setting up schema for tenant: "${tenant}"`);

  // 2. Create schema and set search path
  await client.query(`CREATE SCHEMA IF NOT EXISTS "${tenant}"`);
  await client.query(`SET search_path TO "${tenant}", public`);

  // 3. Execute all DDL inside the tenant's schema
  await client.query(SQL);

  await client.end();
  console.log(`Database initialized successfully for tenant "${tenant}"!`);
}

main();
