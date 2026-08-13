import request from 'supertest';
process.env.TENANT_HOST_MAP = 'test_tenant.localhost=test_tenant';
process.env.TENANT_ALLOWED_HOSTS = 'test_tenant.localhost';
process.env.TENANT_ALLOWLIST = 'test_tenant';
import { app } from '../../app';
import { pool, setupTestDb, teardownTestDb } from './setup/testDbSetup';
import { TenantProfileRepositorySQL } from '../../repositories/tenantProfile/TenantProfileRepositorySQL';
import { TenantBusinessConfigRepositorySQL } from '../../repositories/tenantBusinessConfig/TenantBusinessConfigRepositorySQL';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';

const TENANT = 'test_tenant';
const ORIGIN = 'http://test_tenant.localhost';
const privateKey = fs.readFileSync(path.join(__dirname, '../../../keys/id_rsa_priv.pem'), 'utf8');

// "TenantProfile" y "TenantBusinessConfig" son tablas singleton. Antes el id era
// SERIAL, así que el ON CONFLICT (id) nunca colisionaba: cada guardado insertaba
// una fila nueva y las lecturas seguían devolviendo la vieja (el panel admin
// mostraba "guardado" y el cambio se revertía solo).
describe('Configuración del tenant: se mantiene en una sola fila', () => {
  let client: any;
  let profileRepo: TenantProfileRepositorySQL;
  let businessConfigRepo: TenantBusinessConfigRepositorySQL;
  let adminCookie: string;

  beforeAll(async () => {
    const seed = await setupTestDb();
    client = await pool.connect();
    await client.query(`SET search_path TO "${TENANT}", public`);
    profileRepo = new TenantProfileRepositorySQL(client);
    businessConfigRepo = new TenantBusinessConfigRepositorySQL(client);

    // requireAdmin lee el rol de la fila del usuario, no del token.
    await client.query(`UPDATE "User" SET role_id = 'ADMIN' WHERE id = $1`, [seed.userId]);
    const token = jwt.sign(
      { sub: seed.userId, role: 'ADMIN', email: 'test@user.com', tenant: TENANT },
      privateKey,
      { algorithm: 'RS256', expiresIn: '1h' },
    );
    adminCookie = `auth_token=${token}`;
  });

  afterAll(async () => {
    if (client) client.release();
    await teardownTestDb();
  });

  async function countRows(table: string): Promise<number> {
    const result = await client.query(`SELECT COUNT(*)::int AS count FROM "${table}"`);
    return result.rows[0].count;
  }

  describe('TenantProfile', () => {
    // Estado de alta: lo que deja setupTenantProfile.ts.
    beforeEach(async () => {
      await client.query('DELETE FROM "TenantProfile"');
      await profileRepo.upsertProfile({
        name: 'Complejo Original',
        logo_url: 'https://cdn.ejemplo.com/logo.png',
        address: 'Calle Falsa 123',
        phone: '1122334455',
        timezone: 'America/Argentina/Cordoba',
        frontend_url: 'https://complejo.example.com',
      });
    });

    it('no duplica filas al actualizar y devuelve el último valor guardado', async () => {
      await profileRepo.updateProfile({ name: 'Primer Cambio', address: 'Av. Uno 1', phone: '1100000001' });
      await profileRepo.updateProfile({ name: 'Segundo Cambio', address: 'Av. Dos 2', phone: '1100000002' });

      expect(await countRows('TenantProfile')).toBe(1);

      const profile = await profileRepo.getProfile();
      expect(profile?.name).toBe('Segundo Cambio');
      expect(profile?.address).toBe('Av. Dos 2');
      expect(profile?.phone).toBe('1100000002');
    });

    it('no pisa logo_url, frontend_url ni timezone, que el panel no envía', async () => {
      await profileRepo.updateProfile({ name: 'Otro Nombre', address: null, phone: null });

      const profile = await profileRepo.getProfile();
      expect(profile?.logo_url).toBe('https://cdn.ejemplo.com/logo.png');
      expect(profile?.frontend_url).toBe('https://complejo.example.com');
      expect(profile?.timezone).toBe('America/Argentina/Cordoba');
    });

    it('borra address y phone cuando llegan en null', async () => {
      await profileRepo.updateProfile({ name: 'Complejo Original', address: null, phone: null });

      const profile = await profileRepo.getProfile();
      expect(profile?.address).toBeNull();
      expect(profile?.phone).toBeNull();
    });

    it('upsertProfile conserva los campos que no se especifican', async () => {
      await profileRepo.upsertProfile({ name: 'Nombre Nuevo' });

      expect(await countRows('TenantProfile')).toBe(1);

      const profile = await profileRepo.getProfile();
      expect(profile?.name).toBe('Nombre Nuevo');
      expect(profile?.address).toBe('Calle Falsa 123');
      expect(profile?.timezone).toBe('America/Argentina/Cordoba');
    });
  });

  describe('TenantBusinessConfig', () => {
    beforeEach(async () => {
      await client.query('DELETE FROM "TenantBusinessConfig"');
      await businessConfigRepo.upsertConfig({
        min_booking_anticipation_minutes: 60,
        max_booking_anticipation_days: 30,
        min_cancellation_hours: 24,
        deposit_percentage: 30,
      });
    });

    it('no duplica filas al actualizar y devuelve el último valor guardado', async () => {
      await businessConfigRepo.upsertConfig({
        min_booking_anticipation_minutes: 90,
        max_booking_anticipation_days: 45,
        min_cancellation_hours: 12,
        deposit_percentage: 50,
      });

      expect(await countRows('TenantBusinessConfig')).toBe(1);

      const config = await businessConfigRepo.getConfig();
      expect(Number(config?.deposit_percentage)).toBe(50);
      expect(config?.min_booking_anticipation_minutes).toBe(90);
      expect(config?.max_booking_anticipation_days).toBe(45);
      expect(config?.min_cancellation_hours).toBe(12);
    });

    it('conserva deposit_percentage cuando no se especifica', async () => {
      await businessConfigRepo.upsertConfig({ min_cancellation_hours: 6 });

      const config = await businessConfigRepo.getConfig();
      expect(config?.min_cancellation_hours).toBe(6);
      expect(Number(config?.deposit_percentage)).toBe(30);
      // Los otros dos tampoco vuelven a su default.
      expect(config?.min_booking_anticipation_minutes).toBe(60);
    });
  });

  // El bug original se veía acá: el panel respondía 200 con los datos nuevos y la
  // lectura siguiente devolvía los viejos.
  describe('PUT /tenant/profile (panel admin)', () => {
    beforeEach(async () => {
      await client.query('DELETE FROM "TenantProfile"');
      await profileRepo.upsertProfile({
        name: 'Complejo Original',
        logo_url: 'https://cdn.ejemplo.com/logo.png',
        address: 'Calle Falsa 123',
        phone: '1122334455',
        timezone: 'America/Argentina/Cordoba',
        frontend_url: 'https://complejo.example.com',
      });
    });

    it('el cambio persiste en la lectura siguiente y no duplica filas', async () => {
      const updateResponse = await request(app)
        .put('/tenant/profile')
        .set('Origin', ORIGIN)
        .set('Cookie', adminCookie)
        .send({ name: 'Complejo Nuevo', address: 'Av. Nueva 456', phone: '1199998888' });

      expect(updateResponse.status).toBe(200);

      const readResponse = await request(app).get('/tenant/profile').set('Origin', ORIGIN);

      expect(readResponse.status).toBe(200);
      expect(readResponse.body.profile.name).toBe('Complejo Nuevo');
      expect(readResponse.body.profile.address).toBe('Av. Nueva 456');
      // Los campos que el panel no envía siguen intactos.
      expect(readResponse.body.profile.logo_url).toBe('https://cdn.ejemplo.com/logo.png');
      expect(readResponse.body.profile.frontend_url).toBe('https://complejo.example.com');
      expect(readResponse.body.profile.timezone).toBe('America/Argentina/Cordoba');

      expect(await countRows('TenantProfile')).toBe(1);
    });

    it('borra address y phone cuando llegan vacíos', async () => {
      const updateResponse = await request(app)
        .put('/tenant/profile')
        .set('Origin', ORIGIN)
        .set('Cookie', adminCookie)
        .send({ name: 'Complejo Original', address: '  ', phone: null });

      expect(updateResponse.status).toBe(200);

      const profile = await profileRepo.getProfile();
      expect(profile?.address).toBeNull();
      expect(profile?.phone).toBeNull();
    });
  });
});
