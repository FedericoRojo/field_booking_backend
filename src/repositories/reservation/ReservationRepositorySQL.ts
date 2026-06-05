import { QueryRunner } from '../../infrastructure/db/adapter';
import { Reservation } from '../../domain/models/models';
import { AdminScheduleRow, CreateIntervalReservationPayload, CreateAdminManualReservationPayload, IReservationRepository, PaginatedResult } from '../../domain/reservation/ReservationRepository';

export class ReservationRepositorySQL implements IReservationRepository {
  constructor(private db: QueryRunner) { }

  private intervalIsCoveredByWindows(
    windows: Array<{ start_datetime: string; end_datetime: string }>,
    intervalStart: Date,
    intervalEnd: Date,
  ): boolean {
    let cursor = intervalStart.getTime();
    const targetEnd = intervalEnd.getTime();

    for (const window of windows) {
      const windowStart = new Date(window.start_datetime).getTime();
      const windowEnd = new Date(window.end_datetime).getTime();

      if (windowEnd <= cursor) {
        continue;
      }

      if (windowStart > cursor) {
        return false;
      }

      cursor = Math.max(cursor, windowEnd);
      if (cursor >= targetEnd) {
        return true;
      }
    }

    return cursor >= targetEnd;
  }

  private chooseOwningAvailabilityId(
    windows: Array<{ id: number; start_datetime: string; end_datetime: string }>,
    intervalStart: Date,
    intervalEnd: Date,
  ): number {
    const exactContainer = windows.find((window) => {
      const windowStart = new Date(window.start_datetime).getTime();
      const windowEnd = new Date(window.end_datetime).getTime();
      return windowStart <= intervalStart.getTime() && windowEnd >= intervalEnd.getTime();
    });

    if (exactContainer) {
      return exactContainer.id;
    }

    const firstTouching = windows.find((window) => {
      const windowStart = new Date(window.start_datetime).getTime();
      const windowEnd = new Date(window.end_datetime).getTime();
      return windowStart <= intervalStart.getTime() && windowEnd > intervalStart.getTime();
    });

    if (!firstTouching) {
      throw new Error('Requested interval is outside availability windows');
    }

    return firstTouching.id;
  }

  async create(reservation: Omit<Reservation, 'id' | 'created_at'>): Promise<Reservation> {
    return this.createInterval({
      user_id: reservation.user_id,
      field_id: reservation.field_id,
      start_datetime: reservation.start_datetime,
      end_datetime: reservation.end_datetime,
      final_price: reservation.final_price,
      status: reservation.status,
    });
  }

  async createInterval(payload: CreateIntervalReservationPayload): Promise<Reservation> {
    const startsAt = new Date(payload.start_datetime);
    const endsAt = new Date(payload.end_datetime);

    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new Error('Invalid interval range');
    }

    if (startsAt <= new Date()) {
      throw new Error('Cannot reserve a past interval');
    }

    try {
      await this.db.query('BEGIN');

      const lockedField = await this.db.query('SELECT id, field_type_id FROM "Field" WHERE id = $1 FOR UPDATE', [payload.field_id]);
      if (lockedField.rowCount === 0) {
        await this.db.query('ROLLBACK');
        throw new Error('Field not found');
      }

      const fieldTypeId = lockedField.rows[0].field_type_id;
      const requestedDurationMinutes = (endsAt.getTime() - startsAt.getTime()) / (60 * 1000);

      const allowedDurations = await this.db.query(
        'SELECT slot_duration_minutes FROM "FieldTypeDurationPrice" WHERE field_type_id = $1',
        [fieldTypeId],
      );

      const validDurations = allowedDurations.rows.map((r: any) => r.slot_duration_minutes as number);
      if (!validDurations.includes(requestedDurationMinutes)) {
        await this.db.query('ROLLBACK');
        throw new Error(
          `Invalid reservation duration: ${requestedDurationMinutes} minutes. Allowed durations: ${validDurations.join(', ')} minutes`,
        );
      }

      const candidateAvailabilities = await this.db.query(
        `SELECT id, start_datetime, end_datetime
         FROM "Availability" a
         WHERE a.field_id = $1
           AND a.end_datetime > $2::timestamptz
           AND a.start_datetime < $3::timestamptz
         ORDER BY a.start_datetime ASC, a.end_datetime ASC, a.id ASC
         FOR UPDATE`,
        [payload.field_id, startsAt.toISOString(), endsAt.toISOString()],
      );

      const windows = candidateAvailabilities.rows as Array<{ id: number; start_datetime: string; end_datetime: string }>;
      if (!this.intervalIsCoveredByWindows(windows, startsAt, endsAt)) {
        await this.db.query('ROLLBACK');
        throw new Error('Requested interval is outside availability windows');
      }

      const availabilityId = this.chooseOwningAvailabilityId(windows, startsAt, endsAt);

      const conflict = await this.db.query(
        `SELECT 1
         FROM "Reservation" r
         WHERE r.status <> 'CANCELLED'
           AND r.field_id = $1
           AND NOT (r.end_datetime <= $2::timestamptz OR r.start_datetime >= $3::timestamptz)
         LIMIT 1`,
        [payload.field_id, startsAt.toISOString(), endsAt.toISOString()],
      );

      if (conflict.rowCount > 0) {
        await this.db.query('ROLLBACK');
        throw new Error('Interval not available');
      }

      const created = await this.db.query(
        `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          payload.user_id,
          payload.field_id,
          availabilityId,
          startsAt.toISOString(),
          endsAt.toISOString(),
          payload.final_price,
          payload.status || 'CONFIRMED',
          payload.source || 'WEB',
        ],
      );

      await this.db.query('COMMIT');
      return created.rows[0];
    } catch (err) {
      await this.db.query('ROLLBACK');
      throw err;
    }
  }

  async createAdminManualReservationTransaction(payload: CreateAdminManualReservationPayload): Promise<Reservation> {
    const startsAt = new Date(payload.reservation.start_datetime);
    const endsAt = new Date(payload.reservation.end_datetime);

    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new Error('Invalid interval range');
    }

    if (startsAt <= new Date()) {
      throw new Error('Cannot reserve a past interval');
    }

    try {
      await this.db.query('BEGIN');

      const lockedField = await this.db.query('SELECT id, field_type_id FROM "Field" WHERE id = $1 FOR UPDATE', [payload.reservation.field_id]);
      if (lockedField.rowCount === 0) {
        await this.db.query('ROLLBACK');
        throw new Error('Field not found');
      }

      const fieldTypeId = lockedField.rows[0].field_type_id;
      const requestedDurationMinutes = (endsAt.getTime() - startsAt.getTime()) / (60 * 1000);

      const allowedDurations = await this.db.query(
        'SELECT slot_duration_minutes FROM "FieldTypeDurationPrice" WHERE field_type_id = $1',
        [fieldTypeId],
      );

      const validDurations = allowedDurations.rows.map((r: any) => r.slot_duration_minutes as number);
      if (!validDurations.includes(requestedDurationMinutes)) {
        await this.db.query('ROLLBACK');
        throw new Error(
          `Invalid reservation duration: ${requestedDurationMinutes} minutes. Allowed durations: ${validDurations.join(', ')} minutes`,
        );
      }

      const candidateAvailabilities = await this.db.query(
        `SELECT id, start_datetime, end_datetime
         FROM "Availability" a
         WHERE a.field_id = $1
           AND a.end_datetime > $2::timestamptz
           AND a.start_datetime < $3::timestamptz
         ORDER BY a.start_datetime ASC, a.end_datetime ASC, a.id ASC
         FOR UPDATE`,
        [payload.reservation.field_id, startsAt.toISOString(), endsAt.toISOString()],
      );

      const windows = candidateAvailabilities.rows as Array<{ id: number; start_datetime: string; end_datetime: string }>;
      if (!this.intervalIsCoveredByWindows(windows, startsAt, endsAt)) {
        await this.db.query('ROLLBACK');
        throw new Error('Requested interval is outside availability windows');
      }

      const availabilityId = this.chooseOwningAvailabilityId(windows, startsAt, endsAt);

      const conflict = await this.db.query(
        `SELECT 1
         FROM "Reservation" r
         WHERE r.status <> 'CANCELLED'
           AND r.field_id = $1
           AND NOT (r.end_datetime <= $2::timestamptz OR r.start_datetime >= $3::timestamptz)
         LIMIT 1`,
        [payload.reservation.field_id, startsAt.toISOString(), endsAt.toISOString()],
      );

      if (conflict.rowCount > 0) {
        await this.db.query('ROLLBACK');
        throw new Error('Interval not available');
      }

      const created = await this.db.query(
        `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          payload.reservation.user_id,
          payload.reservation.field_id,
          availabilityId,
          startsAt.toISOString(),
          endsAt.toISOString(),
          payload.reservation.final_price,
          payload.reservation.status,
          payload.reservation.source,
        ],
      );

      const createdReservation = created.rows[0];

      await this.db.query(
        `INSERT INTO "GuestData" (reservation_id, name, phone) VALUES ($1, $2, $3)`,
        [createdReservation.id, payload.guestData.name, payload.guestData.phone]
      );

      for (const payment of payload.payments) {
        await this.db.query(
          `INSERT INTO "Payment" (reservation_id, amount, paid_at, method_id, status, external_reference, type)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            createdReservation.id,
            payment.amount,
            payment.paid_at,
            payment.method_id,
            payment.status,
            payment.external_reference,
            payment.type,
          ]
        );
      }

      await this.db.query('COMMIT');
      return createdReservation;
    } catch (err) {
      await this.db.query('ROLLBACK');
      throw err;
    }
  }

  async createBulkAdminManualReservationsTransaction(payloads: CreateAdminManualReservationPayload[]): Promise<Reservation[]> {
    if (payloads.length === 0) return [];

    try {
      await this.db.query('BEGIN');
      const createdReservations: Reservation[] = [];

      for (let i = 0; i < payloads.length; i++) {
        const payload = payloads[i];
        const startsAt = new Date(payload.reservation.start_datetime);
        const endsAt = new Date(payload.reservation.end_datetime);

        if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
          throw new Error('Invalid interval range');
        }
        if (startsAt <= new Date()) {
          throw new Error('Cannot reserve a past interval');
        }

        const lockedField = await this.db.query('SELECT id, field_type_id FROM "Field" WHERE id = $1 FOR UPDATE', [payload.reservation.field_id]);
        if (lockedField.rowCount === 0) {
          throw new Error('Field not found');
        }

        const fieldTypeId = lockedField.rows[0].field_type_id;
        const requestedDurationMinutes = (endsAt.getTime() - startsAt.getTime()) / (60 * 1000);

        const allowedDurations = await this.db.query(
          'SELECT slot_duration_minutes FROM "FieldTypeDurationPrice" WHERE field_type_id = $1',
          [fieldTypeId],
        );

        const validDurations = allowedDurations.rows.map((r: any) => r.slot_duration_minutes as number);
        if (!validDurations.includes(requestedDurationMinutes)) {
          throw new Error(
            `Invalid reservation duration: ${requestedDurationMinutes} minutes. Allowed durations: ${validDurations.join(', ')} minutes`,
          );
        }

        const candidateAvailabilities = await this.db.query(
          `SELECT id, start_datetime, end_datetime
          FROM "Availability" a
          WHERE a.field_id = $1
            AND a.is_deleted = false
            AND a.end_datetime > $2::timestamptz
            AND a.start_datetime < $3::timestamptz
          ORDER BY a.start_datetime ASC, a.end_datetime ASC, a.id ASC
          FOR UPDATE`,
          [payload.reservation.field_id, startsAt.toISOString(), endsAt.toISOString()],
        );

        const windows = candidateAvailabilities.rows as Array<{ id: number; start_datetime: string; end_datetime: string }>;
        if (!this.intervalIsCoveredByWindows(windows, startsAt, endsAt)) {
          throw new Error(`Requested interval is outside availability windows (week ${i + 1})`);
        }

        const availabilityId = this.chooseOwningAvailabilityId(windows, startsAt, endsAt);

        const conflict = await this.db.query(
          `SELECT 1
           FROM "Reservation" r
           WHERE r.status <> 'CANCELLED'
             AND r.field_id = $1
             AND NOT (r.end_datetime <= $2::timestamptz OR r.start_datetime >= $3::timestamptz)
           LIMIT 1`,
          [payload.reservation.field_id, startsAt.toISOString(), endsAt.toISOString()],
        );

        if (conflict.rowCount > 0) {
          throw new Error(`Interval not available (week ${i + 1})`);
        }

        const created = await this.db.query(
          `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING *`,
          [
            payload.reservation.user_id,
            payload.reservation.field_id,
            availabilityId,
            startsAt.toISOString(),
            endsAt.toISOString(),
            payload.reservation.final_price,
            payload.reservation.status,
            payload.reservation.source,
          ],
        );

        const createdReservation = created.rows[0];

        await this.db.query(
          `INSERT INTO "GuestData" (reservation_id, name, phone) VALUES ($1, $2, $3)`,
          [createdReservation.id, payload.guestData.name, payload.guestData.phone]
        );

        for (const payment of payload.payments) {
          await this.db.query(
            `INSERT INTO "Payment" (reservation_id, amount, paid_at, method_id, status, external_reference, type)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              createdReservation.id,
              payment.amount,
              payment.paid_at,
              payment.method_id,
              payment.status,
              payment.external_reference,
              payment.type,
            ]
          );
        }

        createdReservations.push(createdReservation);
      }

      await this.db.query('COMMIT');
      return createdReservations;
    } catch (err) {
      await this.db.query('ROLLBACK');
      throw err;
    }
  }

  async getBookedIntervalsByFieldAndRange(
    fieldId: number,
    startUtc: string,
    endUtc: string,
  ): Promise<Array<{ start_datetime: string; end_datetime: string }>> {
    const result = await this.db.query(
      `SELECT start_datetime, end_datetime
       FROM "Reservation"
       WHERE field_id = $1
         AND status <> 'CANCELLED'
         AND NOT (end_datetime <= $2::timestamptz OR start_datetime >= $3::timestamptz)
       ORDER BY start_datetime ASC`,
      [fieldId, startUtc, endUtc],
    );

    return result.rows;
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

  async getAllByUserPaginated(userId: number, page: number, limit: number): Promise<PaginatedResult<Reservation>> {
    const offset = (page - 1) * limit;

    const [countResult, dataResult] = await Promise.all([
      this.db.query(
        'SELECT COUNT(*) AS total FROM "Reservation" WHERE user_id = $1',
        [userId],
      ),
      this.db.query(
        'SELECT * FROM "Reservation" WHERE user_id = $1 ORDER BY start_datetime DESC LIMIT $2 OFFSET $3',
        [userId, limit, offset],
      ),
    ]);
    return {
      data: dataResult.rows,
      total: parseInt(countResult.rows[0].total, 10),
      page,
      limit,
    };
  }

  async getAdminSchedule(startUtc: string, endUtc: string): Promise<AdminScheduleRow[]> {
    const res = await this.db.query(
      `SELECT
          r.id AS slot_id,
          r.availability_id AS availability_id,
          r.start_datetime AS slot_start_datetime,
          r.end_datetime AS slot_end_datetime,
          f.id AS field_id,
          f.name AS field_name,
          r.id AS reservation_id,
          u.id AS reservation_user_id,
          r.status AS reservation_status,
          r.source AS reservation_source,
          r.created_at AS reservation_created_at,
          r.final_price AS reservation_final_price,
          COALESCE(u.name, gd.name) AS user_name,
          COALESCE(u.phone, gd.phone) AS user_phone,
          u.email AS user_email
       FROM "Reservation" r
       JOIN "Field" f ON f.id = r.field_id
       LEFT JOIN "User" u ON u.id = r.user_id
       LEFT JOIN "GuestData" gd ON gd.reservation_id = r.id
       WHERE r.start_datetime >= $1::timestamptz
         AND r.start_datetime < $2::timestamptz
       ORDER BY r.start_datetime ASC, f.id ASC`,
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

  async cancelStalePendingReservations(timeoutMinutes: number): Promise<number[]> {
    const res = await this.db.query(
      `UPDATE "Reservation"
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancelled_by_user_id = user_id
       WHERE status = 'PENDING' 
         AND created_at < NOW() - INTERVAL '1 minute' * $1
       RETURNING id`,
      [timeoutMinutes]
    );
    return res.rows.map((r: any) => r.id);
  }
}


