import { Pool } from 'pg';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import bcrypt from 'bcrypt';

dotenv.config();

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || `postgresql://${process.env.DB_USER}:${process.env.DB_PASSWORD}@${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_DATABASE}`,
});

const TEST_TENANT = 'test_tenant';

export async function setupTestDb() {
  const client = await pool.connect();
  try {
    // Drop the schema if it exists from a previous failed run
    await client.query(`DROP SCHEMA IF EXISTS "${TEST_TENANT}" CASCADE`);
    await client.query(`CREATE SCHEMA "${TEST_TENANT}"`);
    await client.query(`SET search_path TO "${TEST_TENANT}", public`);

    // Extract SQL from dbinit.js (we can't easily require it, so we'll read it)
    const dbInitPath = path.join(__dirname, '../../../../src/config/dbinit.js');
    const dbInitContent = fs.readFileSync(dbInitPath, 'utf8');
    
    // Extract everything between const SQL = ` and `;
    const sqlMatch = dbInitContent.match(/const SQL = `([\s\S]*?)`;/);
    if (!sqlMatch) throw new Error('Could not find SQL string in dbinit.js');
    
    const sql = sqlMatch[1];
    await client.query(sql);

    // Seed Data for tests
    const passwordHash = await bcrypt.hash('password123', 10);
    
    // 1. User
    const userRes = await client.query(
      `INSERT INTO "User" (role_id, name, email, phone) VALUES ('BASIC', 'Test User', 'test@user.com', '1122334455') RETURNING id`
    );
    const userId = userRes.rows[0].id;
    
    await client.query(
      `INSERT INTO "LocalAuth" (user_id, password_hash, password_salt) VALUES ($1, $2, 'salt')`,
      [userId, passwordHash]
    );

    // 2. FieldType
    const fieldTypeRes = await client.query(
      `INSERT INTO "FieldType" (name) VALUES ('Fútbol 5') RETURNING id`
    );
    const fieldTypeId = fieldTypeRes.rows[0].id;

    // 3. FieldTypeDurationPrice
    await client.query(
      `INSERT INTO "FieldTypeDurationPrice" (field_type_id, slot_duration_minutes, price_per_slot) VALUES ($1, 60, 5000)`,
      [fieldTypeId]
    );

    // 4. Field
    const fieldRes = await client.query(
      `INSERT INTO "Field" (name, field_type_id) VALUES ('Cancha 1', $1) RETURNING id`,
      [fieldTypeId]
    );
    const fieldId = fieldRes.rows[0].id;

    // 5. Availability
    const availRes = await client.query(
      `INSERT INTO "Availability" (field_id, employee_id, start_datetime, end_datetime) VALUES ($1, $2, '2025-01-01T08:00:00Z', '2030-01-01T23:00:00Z') RETURNING id`,
      [fieldId, userId]
    );
    const availabilityId = availRes.rows[0].id;

    // 6. Tenant Configs
    const { encrypt } = require('../../../utils/crypto');
    await client.query(
      `INSERT INTO "TenantProfile" (name, timezone) VALUES ('Test Complex', 'America/Argentina/Buenos_Aires')`
    );
    await client.query(
      `INSERT INTO "TenantBusinessConfig" (min_booking_anticipation_minutes, max_booking_anticipation_days, min_cancellation_hours, deposit_percentage) VALUES (60, 30, 24, 30)`
    );
    // La pasarela (MercadoPago) debe estar activa y con credenciales encriptadas
    await client.query(
      `INSERT INTO "TenantPaymentProviderConfig" (provider, access_token, webhook_secret, is_active) VALUES ('mercadopago', $1, $2, true)`,
      [encrypt('test_token'), encrypt('test_secret')]
    );

    return { userId, fieldId, fieldTypeId, availabilityId };
  } finally {
    client.release();
  }
}

export async function teardownTestDb() {
  const client = await pool.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS "${TEST_TENANT}" CASCADE`);
  } finally {
    client.release();
    await pool.end();
  }
}
