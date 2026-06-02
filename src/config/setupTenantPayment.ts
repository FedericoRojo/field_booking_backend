import { Pool } from 'pg';
import dotenv from 'dotenv';
import { TenantPaymentConfigRepositorySQL } from '../repositories/tenantPaymentConfig/TenantPaymentConfigRepositorySQL';

// Cargar variables de entorno
dotenv.config();

const args = process.argv.slice(2);
const tenant = args[0];
const accessToken = args[1];
const webhookSecret = args[2];
const frontendUrl = args[3] || 'http://localhost:5173';
const backendUrl = args[4] || 'http://localhost:3001';
const depositPercentage = args[5] ? Number(args[5]) : 50;

if (!tenant || !accessToken || !webhookSecret) {
  console.error('Uso incorrecto del script.');
  console.error('Comando: npx ts-node src/config/setupTenantPayment.ts <tenant> <access_token> <webhook_secret> [frontend_url] [backend_url] [deposit_percentage]');
  console.error('Ejemplo: npx ts-node src/config/setupTenantPayment.ts localhost APP_USR-123... secret123... http://localhost:5173 http://localhost:3001 20');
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
    console.log(`Configurando pagos para el tenant: "${tenant}"`);

    // Asegurar que estamos trabajando sobre el esquema del tenant
    await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

    const repo = new TenantPaymentConfigRepositorySQL(client);

    const config = await repo.upsertConfig({
      mp_access_token: accessToken,
      mp_webhook_secret: webhookSecret,
      frontend_url: frontendUrl,
      backend_url: backendUrl,
      deposit_percentage: depositPercentage,
      is_active: true,
    });

    console.log('¡Configuración guardada exitosamente con credenciales encriptadas!');
    console.log('Datos guardados:');
    console.log(` - Frontend URL: ${config.frontend_url}`);
    console.log(` - Backend URL:  ${config.backend_url}`);
    console.log(` - Seña:         ${config.deposit_percentage}%`);
    console.log(` - Estado:       ${config.is_active ? 'Activo' : 'Inactivo'}`);
    
  } catch (err) {
    console.error('Error al guardar la configuración:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
