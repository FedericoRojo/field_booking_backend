import { Pool } from 'pg';
import dotenv from 'dotenv';
import { TenantProfileRepositorySQL } from '../repositories/tenantProfile/TenantProfileRepositorySQL';
import { TenantBusinessConfigRepositorySQL } from '../repositories/tenantBusinessConfig/TenantBusinessConfigRepositorySQL';

// Cargar variables de entorno
dotenv.config();

const args = process.argv.slice(2);
const tenant                    = args[0];
const name                      = args[1];
const address                   = args[2] || null;
const phone                     = args[3] || null;
const logoUrl                   = args[4] || null;
const timezone                  = args[5] || 'America/Argentina/Buenos_Aires';
const frontendUrl               = args[6] || null;
const minAnticipationMinutes    = args[7] ? Number(args[7]) : 60;
const maxAnticipationDays       = args[8] ? Number(args[8]) : 30;
const minCancellationHours      = args[9] ? Number(args[9]) : 24;
const depositPercentage         = args[10] ? Number(args[10]) : undefined;

if (depositPercentage !== undefined
  && (!Number.isFinite(depositPercentage) || depositPercentage < 0 || depositPercentage > 100)) {
  console.error(`Porcentaje de seña inválido: "${args[10]}". Debe ser un número entre 0 y 100.`);
  process.exit(1);
}

if (!tenant || !name) {
  console.error('Uso incorrecto del script.');
  console.error(
    'Comando: npx ts-node src/config/setupTenantProfile.ts ' +
    '<tenant> <name> [address] [phone] [logo_url] [timezone] [frontend_url] ' +
    '[min_anticipation_minutes] [max_anticipation_days] [min_cancellation_hours] [deposit_percentage]',
  );
  console.error(
    'Ejemplo: npx ts-node src/config/setupTenantProfile.ts localhost "Mi Complejo" "Av. Siempreviva 742" "1112345678"',
  );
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
    console.log(`Configurando perfil para el tenant: "${tenant}"`);

    // Asegurar que estamos trabajando sobre el esquema del tenant
    await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

    const profileRepo = new TenantProfileRepositorySQL(client);
    const businessConfigRepo = new TenantBusinessConfigRepositorySQL(client);

    // deposit_percentage es NOT NULL sin default: en el alta hay que pasarlo sí o sí.
    // En corridas posteriores se puede omitir y se conserva el valor guardado.
    const existingBusinessConfig = await businessConfigRepo.getConfig();
    if (!existingBusinessConfig && depositPercentage === undefined) {
      console.error('Falta el porcentaje de seña (argumento 11), que es obligatorio al dar de alta el tenant.');
      console.error(
        'Ejemplo: npx ts-node src/config/setupTenantProfile.ts ' +
        `${tenant} "${name}" "" "" "" "America/Argentina/Buenos_Aires" "https://mi-dominio.com" 60 30 24 50`,
      );
      process.exitCode = 1;
      return;
    }

    const profile = await profileRepo.upsertProfile({
      name,
      address: address ?? undefined,
      phone: phone ?? undefined,
      logo_url: logoUrl ?? undefined,
      timezone,
      frontend_url: frontendUrl ?? undefined,
    });

    const businessConfig = await businessConfigRepo.upsertConfig({
      min_booking_anticipation_minutes: minAnticipationMinutes,
      max_booking_anticipation_days: maxAnticipationDays,
      min_cancellation_hours: minCancellationHours,
      deposit_percentage: depositPercentage,
    });

    console.log('¡Configuración guardada exitosamente!');
    console.log('Perfil del tenant:');
    console.log(` - Nombre:    ${profile.name}`);
    console.log(` - Dirección: ${profile.address ?? '(no configurada)'}`);
    console.log(` - Teléfono:  ${profile.phone ?? '(no configurado)'}`);
    console.log(` - Timezone:  ${profile.timezone}`);
    console.log(` - Frontend:  ${profile.frontend_url ?? '(no configurada)'}`);
    console.log('Configuración de negocio:');
    console.log(` - Anticipación mínima:  ${businessConfig.min_booking_anticipation_minutes} minutos`);
    console.log(` - Anticipación máxima:  ${businessConfig.max_booking_anticipation_days} días`);
    console.log(` - Cancelación mínima:   ${businessConfig.min_cancellation_hours} horas`);
    console.log(` - Porcentaje de seña:   ${businessConfig.deposit_percentage}%`);

  } catch (err) {
    console.error('Error al guardar la configuración:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
