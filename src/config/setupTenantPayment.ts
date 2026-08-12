import { Pool } from 'pg';
import dotenv from 'dotenv';
import { TenantPaymentProviderConfigRepositorySQL } from '../repositories/tenantPaymentProviderConfig/TenantPaymentProviderConfigRepositorySQL';
import { isSupportedPaymentProvider, SUPPORTED_PAYMENT_PROVIDERS } from '../infrastructure/payment/paymentProviderRegistry';
import { PaymentProviderEnum } from '../domain/models/models';

// Cargar variables de entorno
dotenv.config();

const args = process.argv.slice(2);
const tenant = args[0];
const accessToken = args[2];
const webhookSecret = args[3];
const frontendUrl = args[4] || 'http://localhost:5173';
const backendUrl = args[5] || 'http://localhost:3001';

const usage = [
  'Uso incorrecto del script.',
  'Comando: npx ts-node src/config/setupTenantPayment.ts <tenant> <provider> <access_token> <webhook_secret> [frontend_url] [backend_url]',
  'Ejemplo: npx ts-node src/config/setupTenantPayment.ts localhost mercadopago APP_USR-123... secret123... http://localhost:5173 http://localhost:3001',
  `Pasarelas soportadas: ${SUPPORTED_PAYMENT_PROVIDERS.join(', ')}`,
];

function parseProvider(value: string | undefined): PaymentProviderEnum {
  if (!isSupportedPaymentProvider(value)) {
    console.error(`Pasarela desconocida: "${value}".`);
    console.error(`Pasarelas soportadas: ${SUPPORTED_PAYMENT_PROVIDERS.join(', ')}`);
    process.exit(1);
  }
  return value;
}

if (!tenant || !args[1] || !accessToken || !webhookSecret) {
  usage.forEach((line) => console.error(line));
  process.exit(1);
}

const provider = parseProvider(args[1]);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function main() {
  const client = await pool.connect();
  try {
    console.log(`Configurando pagos (${provider}) para el tenant: "${tenant}"`);

    // Asegurar que estamos trabajando sobre el esquema del tenant
    await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

    const repo = new TenantPaymentProviderConfigRepositorySQL(client);

    // Token estático (legacy): token_expires_at queda NULL, nunca se refresca.
    const config = await repo.upsertConfig(provider, {
      access_token: accessToken,
      webhook_secret: webhookSecret,
      frontend_url: frontendUrl,
      backend_url: backendUrl,
      is_active: true,
    });

    console.log('¡Configuración guardada exitosamente con credenciales encriptadas!');
    console.log('Datos guardados:');
    console.log(` - Pasarela:     ${config.provider}`);
    console.log(` - Frontend URL: ${config.frontend_url}`);
    console.log(` - Backend URL:  ${config.backend_url}`);
    console.log(` - Estado:       ${config.is_active ? 'Activo' : 'Inactivo'}`);
    console.log('Nota: el porcentaje de seña se configura con setupTenantProfile.ts');
  } catch (err) {
    console.error('Error al guardar la configuración:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
