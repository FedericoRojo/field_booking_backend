-- Brings Reservation/Payment up to date with dbinit.js. This tenant schema was
-- originally created before cancellation_reason, the mp_* payment tracking
-- columns, and the overlap-prevention exclusion constraint existed.

ALTER TABLE "Reservation" ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS chk_cancel_fields;
ALTER TABLE "Reservation"
  ADD CONSTRAINT chk_cancel_fields
  CHECK ((status = 'CANCELLED' AND cancelled_at IS NOT NULL)
     OR (status != 'CANCELLED' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_reservation_no_overlap'
  ) THEN
    ALTER TABLE "Reservation"
      ADD CONSTRAINT excl_reservation_no_overlap
      EXCLUDE USING gist (
        field_id WITH =,
        tstzrange(start_datetime, end_datetime) WITH &&
      ) WHERE (status <> 'CANCELLED');
  END IF;
END $$;

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS mp_preference_id TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS mp_init_point TEXT;
