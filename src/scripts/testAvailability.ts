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

async function ensureOne(pool: Pool) {
  // ensure FieldType
  const ftRes = await pool.query('SELECT id, slot_duration_minutes FROM FieldType LIMIT 1');
  let fieldTypeId: number;
  let slotMinutes = 30;
  if (ftRes.rowCount === 0) {
    const insert = await pool.query(`INSERT INTO FieldType (name, price_per_slot, slot_duration_minutes) VALUES ($1,$2,$3) RETURNING id, slot_duration_minutes`, ['Default', 100, 30]);
    fieldTypeId = insert.rows[0].id;
    slotMinutes = insert.rows[0].slot_duration_minutes;
    console.log('Inserted FieldType', fieldTypeId);
  } else {
    fieldTypeId = ftRes.rows[0].id;
    slotMinutes = ftRes.rows[0].slot_duration_minutes;
    console.log('Found FieldType', fieldTypeId, 'slotMinutes', slotMinutes);
  }

  // ensure Field
  const fRes = await pool.query('SELECT id FROM Field WHERE field_type_id = $1 LIMIT 1', [fieldTypeId]);
  let fieldId: number;
  if (fRes.rowCount === 0) {
    const insert = await pool.query('INSERT INTO Field (name, field_type_id) VALUES ($1,$2) RETURNING id', ['Default Field', fieldTypeId]);
    fieldId = insert.rows[0].id;
    console.log('Inserted Field', fieldId);
  } else {
    fieldId = fRes.rows[0].id;
    console.log('Found Field', fieldId);
  }

  

  // ensure a user (employee and customer)
  // ensure Roles exist and pick EMPLOYEE role id
  const roleCount = await pool.query('SELECT COUNT(*)::int AS cnt FROM "Role"');
  if (roleCount.rows[0].cnt === 0) {
    await pool.query("INSERT INTO \"Role\" (name) VALUES ('BASIC'),('EMPLOYEE'),('ADMIN')");
    console.log('Seeded roles BASIC, EMPLOYEE, ADMIN');
  }
  const empRes = await pool.query('SELECT id FROM "Role" WHERE name = $1 LIMIT 1', ['EMPLOYEE']);
  const roleId = empRes.rows[0].id;

  const uRes = await pool.query('SELECT id FROM "User" LIMIT 1');
  let userId: number;
  if (uRes.rowCount === 0) {
    const insert = await pool.query('INSERT INTO "User" (role_id, name, email) VALUES ($1,$2,$3) RETURNING id', [roleId, 'Test User', 'test@example.com']);
    userId = insert.rows[0].id;
    console.log('Inserted User', userId, 'with role EMPLOYEE');
  } else {
    userId = uRes.rows[0].id;
    console.log('Found User', userId);
  }

  return { fieldTypeId, slotMinutes, fieldId, userId };
}

async function main() {
  const conn = buildConnectionString();
  const pool = new Pool({ connectionString: conn });

  const locator = createServiceLocator(pool, 'pg');

  try {
    const env = await ensureOne(pool);

    console.log('--- Creating availability (2 hours window) ---');
    const start = new Date();
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000); // +2 hours

    const availabilityPayload = {
      field_id: env.fieldId,
      employee_id: env.userId,
      start_datetime: start.toISOString(),
      end_datetime: end.toISOString(),
    } as any;

    const created = await locator.availabilityService.create(availabilityPayload);
    console.log('Created availability:', created);

    const tsRes = await pool.query('SELECT id, start_datetime, end_datetime FROM TimeSlot WHERE availability_id = $1 ORDER BY start_datetime', [created.id]);
    console.log('Generated timeslots:', tsRes.rowCount);
    tsRes.rows.forEach((r: any) => console.log(r));

    console.log('--- Extending availability by 1 hour (should add slots) ---');
    const newEnd = new Date(end.getTime() + 60 * 60 * 1000).toISOString();
    const extended = await locator.availabilityService.update(created.id, { end_datetime: newEnd });
    console.log('Updated availability (extended):', extended);
    const tsRes2 = await pool.query('SELECT id, start_datetime, end_datetime FROM TimeSlot WHERE availability_id = $1 ORDER BY start_datetime', [created.id]);
    console.log('Timeslots after extend:', tsRes2.rowCount);

    console.log('--- Creating a reservation on a middle timeslot to block deletion ---');
    const middle = tsRes2.rows[Math.floor(tsRes2.rows.length / 2)];
    const reserv = await pool.query('INSERT INTO Reservation (user_id, timeslot_id, status) VALUES ($1,$2,$3) RETURNING id', [env.userId, middle.id, 'PENDING']);
    console.log('Created reservation id', reserv.rows[0].id, 'on timeslot', middle.id);

    console.log('--- Attempting to shrink availability to remove the reserved timeslot (should fail) ---');
    // pick a new end that is before the middle slot.start (so it would delete that slot)
    const shrinkEnd = new Date(new Date(middle.start_datetime).getTime() - 1 * 60 * 1000).toISOString();
    try {
      const shrunk = await locator.availabilityService.update(created.id, { end_datetime: shrinkEnd });
      console.log('Shrunk availability unexpectedly succeeded:', shrunk);
    } catch (err: any) {
      console.error('Expected failure when shrinking due to reservation:', err.message || err);
    }

    console.log('--- Cleanup: remove created test data (availability) ---');
    try {
      
      const ts = await pool.query('SELECT id FROM TimeSlot WHERE availability_id = $1', [created.id]);
      if (ts && ts.rowCount && ts.rowCount > 0) {
        const tsIds = ts.rows.map((r: any) => r.id);
        
        const delRes = await pool.query('DELETE FROM Reservation WHERE timeslot_id = ANY($1::int[]) RETURNING id', [tsIds]);
        if (delRes && delRes.rowCount && delRes.rowCount > 0) {
          console.log('Deleted reservations:', delRes.rows.map((r: any) => r.id));
        }
      }
    } catch (err) {
      console.warn('Failed to delete reservations during cleanup:', err);
    }

    await locator.availabilityService.delete(created.id);
    console.log('Deleted availability and its timeslots');

  } catch (err) {
    console.error('Test script error:', err);
  } finally {
    await pool.end();
  }
}

main();
