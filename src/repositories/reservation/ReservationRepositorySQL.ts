import { QueryRunner } from '../../infrastructure/db/adapter';
import { Reservation } from '../../domain/models/models';
import { AdminScheduleRow, IReservationRepository } from '../../domain/reservation/ReservationRepository';

export class ReservationRepositorySQL implements IReservationRepository {
  constructor(private db: QueryRunner) {}

  async create(reservation: Omit<Reservation, 'id' | 'created_at'>): Promise<Reservation> {
    const tsRes = await this.db.query('SELECT id, start_datetime FROM "TimeSlot" WHERE id = $1', [reservation.timeslot_id]);
    if (tsRes.rowCount === 0) throw new Error('TimeSlot not found');

    const isPastOrStarted = await this.db.query(
      'SELECT 1 FROM "TimeSlot" WHERE id = $1 AND start_datetime <= now() LIMIT 1',
      [reservation.timeslot_id],
    );
    if (isPastOrStarted.rowCount > 0) throw new Error('Cannot reserve a past timeslot');

    const existingReservation = await this.db.query(
      `SELECT 1 FROM "Reservation" WHERE timeslot_id = $1 AND status <> 'CANCELLED' LIMIT 1`,
      [reservation.timeslot_id]
    );
    if (existingReservation.rowCount > 0) throw new Error('TimeSlot not available');

    try {
      const insert = await this.db.query(
        `INSERT INTO "Reservation" (user_id, timeslot_id, status) VALUES ($1,$2,$3) RETURNING *`,
        [reservation.user_id, reservation.timeslot_id, reservation.status || 'CONFIRMED']
      );
      return insert.rows[0];
    } catch (err) {
      throw err;
    }
  }

  async getById(id: number): Promise<Reservation | null> {
    const res = await this.db.query('SELECT * FROM "Reservation" WHERE id = $1', [id]);
    return res.rowCount > 0 ? res.rows[0] : null;
  }

  async getAll(): Promise<Reservation[]> {
    const res = await this.db.query('SELECT * FROM "Reservation" ORDER BY created_at DESC');
    return res.rows;
  }

  async getAllByUser(userId: number): Promise<Reservation[]> {
    const res = await this.db.query('SELECT * FROM "Reservation" WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    return res.rows;
  }

  async getAdminSchedule(startUtc: string, endUtc: string): Promise<AdminScheduleRow[]> {
    const res = await this.db.query(
      `SELECT
          ts.id AS slot_id,
          ts.availability_id AS availability_id,
          ts.start_datetime AS slot_start_datetime,
          ts.end_datetime AS slot_end_datetime,
          f.id AS field_id,
          f.name AS field_name,
          r.id AS reservation_id,
          r.user_id AS reservation_user_id,
          r.status AS reservation_status,
          r.created_at AS reservation_created_at,
          u.name AS user_name,
          u.phone AS user_phone,
          u.email AS user_email
       FROM "TimeSlot" ts
       JOIN "Availability" a ON a.id = ts.availability_id
       JOIN "Field" f ON f.id = a.field_id
       LEFT JOIN LATERAL (
         SELECT rr.*
         FROM "Reservation" rr
         WHERE rr.timeslot_id = ts.id
         ORDER BY rr.created_at DESC
         LIMIT 1
       ) r ON TRUE
       LEFT JOIN "User" u ON u.id = r.user_id
       WHERE ts.start_datetime >= $1::timestamptz
         AND ts.start_datetime < $2::timestamptz
       ORDER BY ts.start_datetime ASC, f.id ASC`,
      [startUtc, endUtc]
    );

    return res.rows;
  }

  async update(id: number, updates: Partial<Reservation>): Promise<Reservation | null> {
    const nextStatus = updates.status;
    if (nextStatus === 'CANCELLED' && !updates.cancelled_by_user_id) {
      throw new Error('cancelled_by_user_id is required when status is CANCELLED');
    }

    const res = await this.db.query(
      `UPDATE "Reservation"
       SET status = COALESCE($1, status),
           cancelled_by_user_id = CASE
             WHEN COALESCE($1, status) = 'CANCELLED' THEN COALESCE($2, cancelled_by_user_id)
             ELSE NULL
           END,
           cancelled_at = CASE
             WHEN COALESCE($1, status) = 'CANCELLED' THEN COALESCE($3, cancelled_at, now())
             ELSE NULL
           END
       WHERE id = $4
       RETURNING *`,
      [updates.status ?? null, updates.cancelled_by_user_id ?? null, updates.cancelled_at ?? null, id]
    );

    return res.rowCount > 0 ? res.rows[0] : null;
  }

  async delete(id: number): Promise<boolean> {
    const res = await this.db.query('DELETE FROM "Reservation" WHERE id = $1', [id]);
    return res.rowCount > 0;
  }
}


