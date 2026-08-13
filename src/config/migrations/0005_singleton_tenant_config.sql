-- "TenantProfile" y "TenantBusinessConfig" son conceptualmente una fila por tenant,
-- pero el id era SERIAL: el "ON CONFLICT (id) DO UPDATE" de los repos tomaba un
-- nextval() nuevo en cada INSERT, nunca colisionaba y el DO UPDATE era código muerto.
-- Resultado: cada guardado desde el panel admin insertaba una fila más, mientras las
-- lecturas (SELECT ... LIMIT 1, sin ORDER BY) seguían devolviendo la fila original.
--
-- Esta migración consolida las filas duplicadas en una sola con id = 1 y deja la
-- invariante escrita en el schema, igual que dbinit.js.
--
-- Criterio de consolidación:
--   * name / address / phone y los cuatro numéricos -> valor más reciente no nulo
--     (id más alto): las ediciones del panel que nunca llegaron a aplicarse toman
--     efecto ahora.
--   * logo_url / frontend_url -> misma regla; como el panel los escribía NULL, el
--     valor original sobrevive solo.
--   * timezone -> el de la fila más vieja: el panel siempre mandaba el default, así
--     que tomar el más reciente le pisaría el timezone a un tenant fuera de Buenos Aires.
--   * created_at -> el más viejo.
--
-- Idempotente, y no-op en un schema recién creado con dbinit.js.
-- migrate.js ya envuelve cada archivo en una transacción: no abrir otra acá.

-- 1. Consolidar "TenantProfile".
DO $$
DECLARE
  v_name         VARCHAR(100);
  v_logo_url     TEXT;
  v_address      VARCHAR(255);
  v_phone        VARCHAR(30);
  v_timezone     VARCHAR(60);
  v_frontend_url TEXT;
  v_created_at   TIMESTAMPTZ;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "TenantProfile") THEN
    RETURN;
  END IF;

  SELECT
    (SELECT name         FROM "TenantProfile" WHERE name         IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT logo_url     FROM "TenantProfile" WHERE logo_url     IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT address      FROM "TenantProfile" WHERE address      IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT phone        FROM "TenantProfile" WHERE phone        IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT timezone     FROM "TenantProfile" WHERE timezone     IS NOT NULL ORDER BY id ASC  LIMIT 1),
    (SELECT frontend_url FROM "TenantProfile" WHERE frontend_url IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT MIN(created_at) FROM "TenantProfile")
  INTO v_name, v_logo_url, v_address, v_phone, v_timezone, v_frontend_url, v_created_at;

  -- Ninguna tabla tiene FK hacia "TenantProfile", así que borrar y reinsertar es seguro.
  DELETE FROM "TenantProfile";

  INSERT INTO "TenantProfile" (
    id, name, logo_url, address, phone, timezone, frontend_url, created_at, updated_at
  ) VALUES (
    1, v_name, v_logo_url, v_address, v_phone,
    COALESCE(v_timezone, 'America/Argentina/Buenos_Aires'),
    v_frontend_url, v_created_at, NOW()
  );
END $$;

-- 2. Consolidar "TenantBusinessConfig".
DO $$
DECLARE
  v_min_anticipation INTEGER;
  v_max_anticipation INTEGER;
  v_min_cancellation INTEGER;
  v_deposit          NUMERIC(5,2);
  v_created_at       TIMESTAMPTZ;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "TenantBusinessConfig") THEN
    RETURN;
  END IF;

  SELECT
    (SELECT min_booking_anticipation_minutes FROM "TenantBusinessConfig" WHERE min_booking_anticipation_minutes IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT max_booking_anticipation_days    FROM "TenantBusinessConfig" WHERE max_booking_anticipation_days    IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT min_cancellation_hours           FROM "TenantBusinessConfig" WHERE min_cancellation_hours           IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT deposit_percentage               FROM "TenantBusinessConfig" WHERE deposit_percentage               IS NOT NULL ORDER BY id DESC LIMIT 1),
    (SELECT MIN(created_at) FROM "TenantBusinessConfig")
  INTO v_min_anticipation, v_max_anticipation, v_min_cancellation, v_deposit, v_created_at;

  DELETE FROM "TenantBusinessConfig";

  INSERT INTO "TenantBusinessConfig" (
    id, min_booking_anticipation_minutes, max_booking_anticipation_days,
    min_cancellation_hours, deposit_percentage, created_at, updated_at
  ) VALUES (
    1,
    COALESCE(v_min_anticipation, 60),
    COALESCE(v_max_anticipation, 30),
    COALESCE(v_min_cancellation, 24),
    v_deposit, v_created_at, NOW()
  );
END $$;

-- 3. Fijar la invariante en el schema. Va DESPUÉS de consolidar: con filas id > 1
-- todavía presentes, el ADD CONSTRAINT fallaría (y haría rollback de todo, que es
-- justamente la red de seguridad si la consolidación de arriba dejó algo mal).
ALTER TABLE "TenantProfile" ALTER COLUMN id SET DEFAULT 1;
ALTER TABLE "TenantProfile" DROP CONSTRAINT IF EXISTS chk_tenant_profile_singleton;
ALTER TABLE "TenantProfile" ADD CONSTRAINT chk_tenant_profile_singleton CHECK (id = 1);

ALTER TABLE "TenantBusinessConfig" ALTER COLUMN id SET DEFAULT 1;
ALTER TABLE "TenantBusinessConfig" DROP CONSTRAINT IF EXISTS chk_tenant_business_config_singleton;
ALTER TABLE "TenantBusinessConfig" ADD CONSTRAINT chk_tenant_business_config_singleton CHECK (id = 1);
