import dotenv from 'dotenv';
import { Pool } from 'pg';
import { createServiceLocator } from '../infrastructure/serviceLocator';

dotenv.config();

function buildConnectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const user = process.env.DB_USER || 'appuser';
  const pass = process.env.DB_PASSWORD || 'secret';
  const host = process.env.DB_HOST || 'localhost';
  const port = process.env.DB_PORT || '5432';
  const db = process.env.DB_DATABASE || 'f5_booking';
  return `postgresql://${user}:${pass}@${host}:${port}/${db}`;
}

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function ensureRole(pool: Pool, name: 'BASIC' | 'EMPLOYEE' | 'ADMIN'): Promise<number> {
  const existing = await pool.query('SELECT id FROM "Role" WHERE name = $1 LIMIT 1', [name]);
  if (existing.rowCount && existing.rowCount > 0) return existing.rows[0].id;
  const inserted = await pool.query('INSERT INTO "Role" (name) VALUES ($1) RETURNING id', [name]);
  return inserted.rows[0].id;
}

async function createUser(pool: Pool, roleId: number, name: string, email: string): Promise<number> {
  const inserted = await pool.query(
    'INSERT INTO "User" (role_id, name, email) VALUES ($1,$2,$3) RETURNING id',
    [roleId, name, email]
  );
  return inserted.rows[0].id;
}

async function main() {
  const pool = new Pool({ connectionString: buildConnectionString() });
  const locator = createServiceLocator(pool, 'pg');

  let availabilityId: number | null = null;
  let reservationId: number | null = null;
  let customerUserId: number | null = null;
  let employeeUserId: number | null = null;
  let fieldId: number | null = null;
  let fieldTypeId: number | null = null;

  try {
    const basicRoleId = await ensureRole(pool, 'BASIC');
    const employeeRoleId = await ensureRole(pool, 'EMPLOYEE');

    const suffix = Date.now();
    customerUserId = await createUser(pool, basicRoleId, `Test Customer ${suffix}`, `test.customer.${suffix}@example.com`);
    employeeUserId = await createUser(pool, employeeRoleId, `Test Employee ${suffix}`, `test.employee.${suffix}@example.com`);

    const ftInsert = await pool.query(
      'INSERT INTO FieldType (name, price_per_slot, slot_duration_minutes) VALUES ($1,$2,$3) RETURNING id',
      [`Test FieldType ${suffix}`, 100, 30]
    );
    fieldTypeId = ftInsert.rows[0].id;

    const fInsert = await pool.query(
      'INSERT INTO Field (name, field_type_id) VALUES ($1,$2) RETURNING id',
      [`Test Field ${suffix}`, fieldTypeId]
    );
    fieldId = fInsert.rows[0].id;

    const start = new Date(Date.now() + 15 * 60 * 1000);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);

    const createdAvailability = await locator.availabilityService.create({
      field_id: fieldId,
      employee_id: employeeUserId,
      start_datetime: start.toISOString(),
      end_datetime: end.toISOString(),
    } as any);
    availabilityId = createdAvailability.id;

    const tsRows = await pool.query(
      'SELECT id, status FROM TimeSlot WHERE availability_id = $1 ORDER BY start_datetime ASC',
      [availabilityId]
    );
    ensure(tsRows.rowCount && tsRows.rowCount > 0, 'Expected at least one generated timeslot');

    const targetTimeslotId = tsRows.rows[0].id as number;

    const createdReservation = await locator.reservationService.create({
      user_id: customerUserId,
      timeslot_id: targetTimeslotId,
      status: 'CONFIRMED',
    } as any);
    reservationId = createdReservation.id;
    ensure(createdReservation.timeslot_id === targetTimeslotId, 'Reservation should be linked to selected timeslot');

    const tsBooked = await pool.query('SELECT status FROM TimeSlot WHERE id = $1', [targetTimeslotId]);
    ensure(tsBooked.rows[0].status === 'BOOKED', 'Timeslot should become BOOKED after reservation creation');

    let secondCreateFailed = false;
    try {
      await locator.reservationService.create({
        user_id: customerUserId,
        timeslot_id: targetTimeslotId,
        status: 'CONFIRMED',
      } as any);
    } catch {
      secondCreateFailed = true;
    }
    ensure(secondCreateFailed, 'Creating a second reservation on same timeslot should fail');

    const deleted = await locator.reservationService.delete(reservationId);
    ensure(deleted, 'Reservation deletion should return true');
    reservationId = null;

    const tsOpen = await pool.query('SELECT status FROM TimeSlot WHERE id = $1', [targetTimeslotId]);
    ensure(tsOpen.rows[0].status === 'OPEN', 'Timeslot should return to OPEN after reservation deletion');

    console.log('Reservation test passed');
  } catch (err) {
    console.error('Reservation test failed:', err);
  } finally {
    if (reservationId) {
      await pool.query('DELETE FROM Reservation WHERE id = $1', [reservationId]);
    }
    if (availabilityId) {
      await pool.query('DELETE FROM Availability WHERE id = $1', [availabilityId]);
    }
    if (fieldId) {
      await pool.query('DELETE FROM Field WHERE id = $1', [fieldId]);
    }
    if (fieldTypeId) {
      await pool.query('DELETE FROM FieldType WHERE id = $1', [fieldTypeId]);
    }
    if (customerUserId) {
      await pool.query('DELETE FROM "User" WHERE id = $1', [customerUserId]);
    }
    if (employeeUserId) {
      await pool.query('DELETE FROM "User" WHERE id = $1', [employeeUserId]);
    }
    await pool.end();
  }
}

main();
