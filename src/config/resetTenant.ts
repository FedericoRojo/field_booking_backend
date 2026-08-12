import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// Destructive one-off: drops a tenant's entire schema (all tables, all data)
// so it can be rebuilt from scratch with dbinit.js + setupTenantProfile.ts.
// Requires a literal "CONFIRM" second argument as a safety gate.
const args = process.argv.slice(2);
const tenant = args[0];
const confirmation = args[1];

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

if (!tenant || !TENANT_NAME_REGEX.test(tenant) || confirmation !== 'CONFIRM') {
  console.error('Uso incorrecto del script — requiere confirmación explícita.');
  console.error('Comando: npx ts-node src/config/resetTenant.ts <tenant> CONFIRM');
  console.error('Ejemplo: npx ts-node src/config/resetTenant.ts f5_booking_1 CONFIRM');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function main() {
  const client = await pool.connect();
  try {
    console.log(`Borrando TODO el schema del tenant "${tenant}"...`);
    await client.query(`DROP SCHEMA IF EXISTS ${quotePgIdentifier(tenant)} CASCADE`);
    console.log(`Schema "${tenant}" eliminado.`);
    console.log('Próximos pasos para reconstruir:');
    console.log(`  1. npx ts-node src/config/dbinit.js ${tenant}`);
    console.log(`  2. npx ts-node src/config/setupTenantProfile.ts ${tenant} "<nombre>" ...`);
    console.log('  3. Conectar una pasarela de pago desde /admin/payments (OAuth)');
  } catch (err) {
    console.error('Error al borrar el schema:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
