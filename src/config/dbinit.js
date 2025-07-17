const { Client } = require("pg");
require("dotenv").config();

const SQL = `
CREATE TYPE role_enum AS ENUM ('BASIC', 'EMPLOYEE', 'ADMIN');
CREATE TYPE timeslot_status_enum AS ENUM ('OPEN', 'BOOKED', 'BLOCKED');
CREATE TYPE reservation_status_enum AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'NO_SHOW', 'ATTENDED');
CREATE TYPE payment_status AS ENUM ('PAID', 'PENDING', 'FAILED', 'REFUNDED')

CREATE TABLE "Role" (
  id   SERIAL PRIMARY KEY,
  name role_enum UNIQUE NOT NULL
);

CREATE TABLE "User" (
  id            SERIAL PRIMARY KEY,
  role_id       INTEGER REFERENCES "Role"(id) ON DELETE RESTRICT,
  name          TEXT NOT NULL,
  phone         VARCHAR(20),
  email         TEXT UNIQUE NOT NULL,
  is_reliable   BOOLEAN DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE AuthProvider (
  id   SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL  -- 'google', 'facebook', 'github'
);
 
CREATE TABLE ExternalAuth (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  provider_id      INTEGER NOT NULL REFERENCES AuthProvider(id) ON DELETE CASCADE,
  provider_user_id TEXT,      
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider_id)
);

CREATE TABLE LocalAuth (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL UNIQUE REFERENCES "User"(id) ON DELETE CASCADE,
  password_hash  TEXT NOT NULL,
  password_salt  TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);


CREATE TABLE PricingRule (
  id SERIAL PRIMARY KEY,
  field_type_id INTEGER NOT NULL REFERENCES FieldType(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), 
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  price_per_slot INTEGER NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  CHECK (end_time > start_time)
);


CREATE TABLE FieldType (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  price_per_slot INTEGER NOT NULL,
  slot_duration_minutes INTEGER NOT NULL
) 

CREATE TABLE Field (
  id                     SERIAL PRIMARY KEY,
  name                   TEXT NOT NULL,
  field_type_id          INTEGER NOT NULL REFERENCES FieldType(id) ON DELETE CASCADE
);

CREATE TABLE Availability (
  id               SERIAL PRIMARY KEY,
  field_id         INTEGER NOT NULL REFERENCES Field(id) ON DELETE CASCADE,
  employee_id      INTEGER NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  start_datetime   TIMESTAMPTZ NOT NULL,
  end_datetime     TIMESTAMPTZ NOT NULL,
  recurring_rule   TEXT,
  CHECK (end_datetime > start_datetime)
);

CREATE TABLE TimeSlot (
  id               SERIAL PRIMARY KEY,
  availability_id  INTEGER NOT NULL REFERENCES Availability(id) ON DELETE CASCADE,
  start_datetime   TIMESTAMPTZ NOT NULL,
  end_datetime     TIMESTAMPTZ NOT NULL,
  status           timeslot_status_enum NOT NULL DEFAULT 'OPEN',
  CHECK (end_datetime > start_datetime)
);

CREATE TABLE Reservation (
  id                        SERIAL PRIMARY KEY,
  user_id                   INTEGER NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  timeslot_id               INTEGER NOT NULL REFERENCES TimeSlot(id) ON DELETE RESTRICT,
  status                    reservation_status_enum NOT NULL DEFAULT 'PENDING',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Cancellation info
  cancelled_by_user_id      INTEGER REFERENCES "User"(id) ON DELETE SET NULL,
  cancelled_at              TIMESTAMPTZ,

  -- Attendance info
  attended BOOLEAN
);

ALTER TABLE Reservation
  ADD CONSTRAINT chk_cancel_fields
  CHECK ((status = 'CANCELLED' AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL)
     OR (status != 'CANCELLED' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL));

CREATE TABLE Payment (
   id              SERIAL PRIMARY KEY,
   reservation_id  INTEGER NOT NULL UNIQUE REFERENCES Reservation(id),
   amount          NUMERIC(8,2) NOT NULL,
   paid_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
   method_id       INTEGER NOT NULL REFERENCES PaymentMethod(id),
   status payment_status NOT NULL DEFAULT 'PENDING',  
   external_reference TEXT,
);

CREATE TABLE PaymentMethod (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,         -- ej: 'cash', 'mercadopago', 'card', 'transfer'
  display_name TEXT NOT NULL,        -- ej: 'Efectivo', 'Mercado Pago'
  enabled BOOLEAN DEFAULT TRUE       
);


CREATE INDEX idx_user_email ON "User"(email);
CREATE INDEX idx_userauth_provider ON UserAuth(provider_id, provider_user_id);
CREATE INDEX idx_timeslot_availability ON TimeSlot(availability_id);
CREATE INDEX idx_reservation_timeslot ON Reservation(timeslot_id);
CREATE INDEX idx_reservation_user ON Reservation(user_id);
`;

async function main() {
    console.log("Seeding database...");
    const client = new Client({
        connectionString: `postgresql://${process.env.DB_USER}:${process.env.DB_PASSWORD}@${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_DATABASE}`,
    });
    await client.connect();
    await client.query(SQL);
    await client.end();
    console.log("Database initialized successfully!");
}


main();
