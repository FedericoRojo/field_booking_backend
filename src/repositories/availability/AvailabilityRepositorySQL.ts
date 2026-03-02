import { IAvailabilityRepository } from '../../domain/availability/AvailabilityRepository';
import { Availability } from '../../domain/models/models';
import { QueryRunner } from '../../infrastructure/db/adapter';

type Slot = { start: string; end: string };


function generateSlotsISO(startDatetime: string, endDatetime: string, slotMinutes: number): Slot[] {
    const slots: Slot[] = [];
    const start = new Date(startDatetime);
    const end = new Date(endDatetime);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return slots;
    let cursor = new Date(start);
    while (cursor.getTime() < end.getTime()) {
        const next = new Date(cursor.getTime() + slotMinutes * 60 * 1000);
        if (next.getTime() > end.getTime()) break; // do not create partial slot
        slots.push({ start: cursor.toISOString(), end: next.toISOString() });
        cursor = next;
    }
    return slots;
}

export class AvailabilityRepositorySQL implements IAvailabilityRepository {
    constructor(private db: QueryRunner) {}

    async create(availability: Omit<Availability, 'id'>): Promise<Availability> {
    

        const overlapQuery = `
            SELECT 1 FROM "Availability"
            WHERE field_id = $1
            AND NOT (
                end_datetime <= $2 OR start_datetime >= $3
            )
            LIMIT 1
        `;
        const overlap = await this.db.query(
            overlapQuery,
            [availability.field_id, availability.start_datetime, availability.end_datetime]
        );
        if (overlap.rowCount > 0) {
            throw new Error('Availability overlaps with an existing one for this field');
        }

        try {
            await this.db.query('BEGIN');

            const insertRes = await this.db.query(
                `INSERT INTO "Availability" (field_id, employee_id, start_datetime, end_datetime)
                 VALUES ($1, $2, $3, $4) RETURNING *`,
                [availability.field_id, availability.employee_id, availability.start_datetime, availability.end_datetime]
            );
            const created = insertRes.rows[0];

            const fieldTypeRes = await this.db.query(
                `SELECT ft.slot_duration_minutes FROM "Field" f JOIN "FieldType" ft ON f.field_type_id = ft.id WHERE f.id = $1`,
                [availability.field_id]
            );
            if (fieldTypeRes.rowCount === 0) {
                throw new Error('Field or FieldType not found for provided field_id');
            }
            const slotMinutes = fieldTypeRes.rows[0].slot_duration_minutes;

            
            const slots = generateSlotsISO(created.start_datetime, created.end_datetime, slotMinutes);
            for (const s of slots) {
                await this.db.query(
                    `INSERT INTO "TimeSlot" (availability_id, start_datetime, end_datetime) VALUES ($1, $2, $3)`,
                    [created.id, s.start, s.end]
                );
            }

            await this.db.query('COMMIT');
            return created || null;
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }
    }

    async getById(id: number): Promise<Availability | null> {
        const result = await this.db.query('SELECT * FROM "Availability" WHERE id = $1', [id]);
        return result.rowCount > 0 ? result.rows[0] : null;
    }

    async getAll(options?: { page?: number; pageSize?: number }): Promise<Availability[]> {
        let query = 'SELECT * FROM "Availability"';
        const params: any[] = [];
        if (options?.page !== undefined && options?.pageSize !== undefined) {
            query += ' LIMIT $1 OFFSET $2';
            params.push(options.pageSize, (options.page - 1) * options.pageSize);
        }
        const result = await this.db.query(query, params);
        return result.rows;
    }

    async update(id: number, updates: Partial<Availability>): Promise<Availability | null> {
        
        const current = await this.getById(id);
        if (!current) return null;
        const start_datetime = updates.start_datetime ?? current.start_datetime;
        const end_datetime = updates.end_datetime ?? current.end_datetime;
        const field_id = updates.field_id ?? current.field_id;

        const overlapQuery = `
                        SELECT 1 FROM "Availability"
            WHERE field_id = $1
              AND id <> $2
              AND NOT (
                end_datetime <= $3 OR start_datetime >= $4
              )
            LIMIT 1
        `;
        const overlap = await this.db.query(
            overlapQuery,
            [field_id, id, start_datetime, end_datetime]
        );
        if (overlap.rowCount > 0) {
            throw new Error('Availability overlaps with an existing one for this field');
        }

       
        try {
            await this.db.query('BEGIN');

            const result = await this.db.query(
                `UPDATE "Availability"
                 SET start_datetime = COALESCE($1, start_datetime),
                     end_datetime = COALESCE($2, end_datetime),
                     field_id = COALESCE($3, field_id)
                 WHERE id = $4 RETURNING *`,
                [updates.start_datetime, updates.end_datetime, updates.field_id, id]
            );
            if (result.rowCount === 0) {
                await this.db.query('ROLLBACK');
                return null;
            }
            const updated = result.rows[0];

            
            const fieldTypeRes = await this.db.query(
                `SELECT ft.slot_duration_minutes FROM "Field" f JOIN "FieldType" ft ON f.field_type_id = ft.id WHERE f.id = $1`,
                [updated.field_id]
            );
            if (fieldTypeRes.rowCount === 0) {
                throw new Error('Field or FieldType not found for provided field_id');
            }
            const slotMinutes = fieldTypeRes.rows[0].slot_duration_minutes;

            
            const desired = generateSlotsISO(updated.start_datetime, updated.end_datetime, slotMinutes);
            const desiredSet = new Set(desired.map(d => `${d.start}|${d.end}`));

            
            const existingRes = await this.db.query(`SELECT id, start_datetime, end_datetime FROM "TimeSlot" WHERE availability_id = $1`, [id]);
            const existing = existingRes.rows.map((r: any) => ({ id: r.id, start: r.start_datetime, end: r.end_datetime }));
            const existingMap = new Map(existing.map(e => [`${e.start}|${e.end}`, e.id]));

           
            const toInsert = desired.filter(d => !existingMap.has(`${d.start}|${d.end}`));

           
            const toDelete = existing.filter(e => !desiredSet.has(`${e.start}|${e.end}`));

            if (toDelete.length > 0) {
                const ids = toDelete.map(d => d.id);
               
                const check = await this.db.query(`SELECT 1 FROM "Reservation" WHERE timeslot_id = ANY($1::int[]) LIMIT 1`, [ids]);
                if (check.rowCount > 0) {
                    await this.db.query('ROLLBACK');
                    throw new Error('Cannot remove timeslots that have reservations associated');
                }
                
                await this.db.query(`DELETE FROM "TimeSlot" WHERE id = ANY($1::int[])`, [ids]);
            }

            for (const s of toInsert) {
                await this.db.query(`INSERT INTO "TimeSlot" (availability_id, start_datetime, end_datetime) VALUES ($1, $2, $3)`, [id, s.start, s.end]);
            }

            await this.db.query('COMMIT');
            return updated;
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }
    }

    async delete(id: number): Promise<boolean> {
        try {
            await this.db.query('BEGIN');

            // ensure there are no reservations referencing any timeslot of this availability
            const reservationCheck = await this.db.query(
                `SELECT 1 FROM "Reservation" r JOIN "TimeSlot" t ON r.timeslot_id = t.id WHERE t.availability_id = $1 LIMIT 1`,
                [id]
            );
            if (reservationCheck.rowCount > 0) {
                await this.db.query('ROLLBACK');
                throw new Error('Cannot delete availability while there are reservations for its timeslots');
            }

            // rely on ON DELETE CASCADE on TimeSlot.availability_id to remove timeslots when Availability is deleted
            const result = await this.db.query('DELETE FROM "Availability" WHERE id = $1', [id]);

            await this.db.query('COMMIT');
            return result.rowCount > 0;
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }
    }
}