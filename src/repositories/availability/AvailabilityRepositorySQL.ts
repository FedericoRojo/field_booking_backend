import { IAvailabilityRepository } from '../../domain/availability/AvailabilityRepository';
import { Availability } from '../../domain/models/models';
import { QueryRunner } from '../../infrastructure/db/adapter';

type ReservationRow = {
    id: number;
    user_id: number;
    field_id: number;
    start_datetime: string;
    end_datetime: string;
    final_price: number;
    status: string;
    created_at: string;
    cancelled_by_user_id: number | null;
    cancelled_at: string | null;
    attended: boolean | null;
};

export class AvailabilityRepositorySQL implements IAvailabilityRepository {
    constructor(private db: QueryRunner) { }

    private async validateReservationsCovered(fieldId: number): Promise<void> {
        const uncovered = await this.db.query(
            `SELECT r.id
             FROM "Reservation" r
             WHERE r.field_id = $1
               AND r.status <> 'CANCELLED'
               AND NOT EXISTS (
                 SELECT 1
                 FROM "Availability" a
                 WHERE a.field_id = r.field_id
                   AND a.is_deleted = false
                   AND r.start_datetime >= a.start_datetime
                   AND r.end_datetime <= a.end_datetime
               )
             LIMIT 1`,
            [fieldId],
        );

        if (uncovered.rowCount > 0) {
            throw new Error('Cannot update availability because it would exclude existing reservations');
        }
    }

    private async migrateReservationsToMergedAvailability(params: {
        fieldId: number;
        chainStartIso: string;
        chainEndIso: string;
        mergedAvailabilityId: number;
    }): Promise<void> {
        const reservations = await this.db.query(
            `SELECT id, user_id, field_id, start_datetime, end_datetime, final_price, status,
                    created_at, cancelled_by_user_id, cancelled_at, attended
             FROM "Reservation"
             WHERE field_id = $1
               AND start_datetime >= $2::timestamptz
               AND end_datetime <= $3::timestamptz
             ORDER BY start_datetime ASC, id ASC
             FOR UPDATE`,
            [params.fieldId, params.chainStartIso, params.chainEndIso],
        );

        const reservationRows = reservations.rows as ReservationRow[];
        if (reservationRows.length === 0) {
            return;
        }

        for (const reservation of reservationRows) {
            const insertedReservation = await this.db.query(
                `INSERT INTO "Reservation" (
                    user_id,
                    field_id,
                    availability_id,
                    start_datetime,
                    end_datetime,
                    final_price,
                    status,
                    created_at,
                    cancelled_by_user_id,
                    cancelled_at,
                    attended
                 )
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                 RETURNING id`,
                [
                    reservation.user_id,
                    reservation.field_id,
                    params.mergedAvailabilityId,
                    reservation.start_datetime,
                    reservation.end_datetime,
                    reservation.final_price,
                    reservation.status,
                    reservation.created_at,
                    reservation.cancelled_by_user_id,
                    reservation.cancelled_at,
                    reservation.attended,
                ],
            );

            const newReservationId = insertedReservation.rows[0]?.id as number | undefined;
            if (!newReservationId) {
                throw new Error('Failed to migrate reservation to merged availability');
            }

            await this.db.query(
                `UPDATE "Payment"
                 SET reservation_id = $1
                 WHERE reservation_id = $2`,
                [newReservationId, reservation.id],
            );
        }

        await this.db.query(
            `DELETE FROM "Reservation"
             WHERE id = ANY($1::int[])`,
            [reservationRows.map((row) => row.id)],
        );
    }

    private async mergeContiguousForField(fieldId: number): Promise<void> {
        const availabilitiesResult = await this.db.query(
            `SELECT id, field_id, employee_id, start_datetime, end_datetime
             FROM "Availability"
             WHERE field_id = $1
               AND is_deleted = false
             ORDER BY start_datetime ASC, end_datetime ASC, id ASC
             FOR UPDATE`,
            [fieldId],
        );

        const availabilities = availabilitiesResult.rows as Availability[];
        if (availabilities.length < 2) {
            return;
        }

        const chains: Availability[][] = [];
        let chain: Availability[] = [availabilities[0]];

        for (let index = 1; index < availabilities.length; index += 1) {
            const previous = chain[chain.length - 1];
            const current = availabilities[index];
            const previousEnd = new Date(previous.end_datetime).getTime();
            const currentStart = new Date(current.start_datetime).getTime();

            if (currentStart === previousEnd) {
                chain.push(current);
            } else {
                if (chain.length > 1) {
                    chains.push(chain);
                }
                chain = [current];
            }
        }

        if (chain.length > 1) {
            chains.push(chain);
        }

        for (const contiguousChain of chains) {
            const first = contiguousChain[0];
            const last = contiguousChain[contiguousChain.length - 1];
            const chainStartIso = new Date(first.start_datetime).toISOString();
            const chainEndIso = new Date(last.end_datetime).toISOString();

            const mergedAvailabilityResult = await this.db.query(
                `INSERT INTO "Availability" (field_id, employee_id, start_datetime, end_datetime)
                 VALUES ($1, $2, $3, $4)
                 RETURNING *`,
                [fieldId, first.employee_id, chainStartIso, chainEndIso],
            );

            const mergedAvailability = mergedAvailabilityResult.rows[0] as Availability | undefined;
            if (!mergedAvailability) {
                throw new Error('Failed to create merged availability');
            }

            await this.migrateReservationsToMergedAvailability({
                fieldId,
                chainStartIso,
                chainEndIso,
                mergedAvailabilityId: mergedAvailability.id,
            });

            await this.db.query(
                `DELETE FROM "Availability"
                 WHERE id = ANY($1::int[])`,
                [contiguousChain.map((item) => item.id)],
            );
        }
    }

    async create(availability: Omit<Availability, 'id'>): Promise<Availability> {
        const overlapQuery = `
            SELECT 1 FROM "Availability"
            WHERE field_id = $1
            AND is_deleted = false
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
            const created = insertRes.rows[0] as Availability | undefined;

            if (!created) {
                await this.db.query('ROLLBACK');
                throw new Error('Failed to create availability');
            }

            await this.mergeContiguousForField(availability.field_id);
            await this.validateReservationsCovered(availability.field_id);

            const selected = await this.db.query(
                `SELECT *
                 FROM "Availability"
                 WHERE field_id = $1
                   AND is_deleted = false
                   AND start_datetime <= $2::timestamptz
                   AND end_datetime >= $3::timestamptz
                 ORDER BY start_datetime ASC
                 LIMIT 1`,
                [availability.field_id, availability.start_datetime, availability.end_datetime],
            );

            const normalizedCreated = (selected.rows[0] as Availability | undefined) ?? created;

            await this.db.query('COMMIT');
            return normalizedCreated;
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }
    }

    async getById(id: number): Promise<Availability | null> {
        const result = await this.db.query('SELECT * FROM "Availability" WHERE id = $1 AND is_deleted = false', [id]);
        return result.rowCount > 0 ? result.rows[0] : null;
    }

    async getAll(options?: { page?: number; pageSize?: number }): Promise<Availability[]> {
        let query = 'SELECT * FROM "Availability" WHERE is_deleted = false';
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
              AND is_deleted = false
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
            const updated = result.rows[0] as Availability;

            await this.mergeContiguousForField(updated.field_id);
            await this.validateReservationsCovered(updated.field_id);

            if (updated.field_id !== current.field_id) {
                await this.mergeContiguousForField(current.field_id);
                await this.validateReservationsCovered(current.field_id);
            }

            const selected = await this.db.query(
                `SELECT *
                 FROM "Availability"
                 WHERE field_id = $1
                   AND is_deleted = false
                   AND start_datetime <= $2::timestamptz
                   AND end_datetime >= $3::timestamptz
                 ORDER BY start_datetime ASC
                 LIMIT 1`,
                [updated.field_id, updated.start_datetime, updated.end_datetime],
            );

            const normalizedUpdated = (selected.rows[0] as Availability | undefined) ?? updated;

            await this.db.query('COMMIT');
            return normalizedUpdated;
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }
    }

    async delete(id: number): Promise<boolean> {
        try {
            await this.db.query('BEGIN');

            const current = await this.db.query(
                `SELECT *
                 FROM "Availability"
                 WHERE id = $1
                   AND is_deleted = false
                 FOR UPDATE`,
                [id],
            );

            if (current.rowCount === 0) {
                await this.db.query('ROLLBACK');
                return false;
            }

            const availability = current.rows[0] as Availability;

            const result = await this.db.query('UPDATE "Availability" SET is_deleted = true WHERE id = $1', [id]);

            await this.mergeContiguousForField(availability.field_id);
            await this.validateReservationsCovered(availability.field_id);

            await this.db.query('COMMIT');
            return result.rowCount > 0;
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }
    }
}