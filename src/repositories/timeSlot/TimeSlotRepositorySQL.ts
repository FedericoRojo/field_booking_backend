import { QueryRunner } from '../../infrastructure/db/adapter';
import { TimeSlot, TimeSlotWithPrice } from '../../domain/models/models';
import {  ITimeSlotRepository} from '../../domain/timeSlot/TimeSlotRepository';

export class TimeSlotRepositorySQL implements ITimeSlotRepository {
  constructor(private db: QueryRunner) {}

  async getByFieldType(fieldTypeID: number): Promise<TimeSlotWithPrice[]> {
    const res = await this.db.query(
      `SELECT
          ts.start_datetime AS "startTime",
          ts.end_datetime AS "endTime",
          COALESCE(pr_match.price_per_slot, ft.price_per_slot) AS price
       FROM "TimeSlot" ts
       INNER JOIN "Availability" a ON a.id = ts.availability_id
       INNER JOIN "Field" f ON f.id = a.field_id
       INNER JOIN "FieldType" ft ON ft.id = f.field_type_id
       LEFT JOIN LATERAL (
         SELECT pr.price_per_slot
         FROM "PricingRule" pr
         WHERE pr.field_type_id = ft.id
           AND pr.day_of_week = EXTRACT(ISODOW FROM ts.start_datetime AT TIME ZONE 'UTC')::int
           AND (ts.start_datetime AT TIME ZONE 'UTC')::time >= pr.start_time
           AND (ts.start_datetime AT TIME ZONE 'UTC')::time < pr.end_time
         ORDER BY pr.start_time DESC
         LIMIT 1
       ) pr_match ON TRUE
       WHERE ft.id = $1
       ORDER BY ts.start_datetime ASC`,
      [fieldTypeID]
    );
    return res.rows;
  }

  async getByFieldAndRange(fieldId: number, startUtc: string, endUtc: string): Promise<any[]> {
    const res = await this.db.query(
      `SELECT
          ts.id,
          ts.availability_id,
          ts.start_datetime,
          ts.end_datetime,
          COALESCE(pr_match.price_per_slot, ft.price_per_slot) AS price,
          CASE
            WHEN EXISTS (
              SELECT 1
              FROM "Reservation" r
              WHERE r.timeslot_id = ts.id
                AND r.status <> 'CANCELLED'
            ) THEN 'BOOKED'
            ELSE 'OPEN'
          END AS status
       FROM "TimeSlot" ts
       INNER JOIN "Availability" a ON a.id = ts.availability_id
       INNER JOIN "Field" f ON f.id = a.field_id
       INNER JOIN "FieldType" ft ON ft.id = f.field_type_id
       LEFT JOIN LATERAL (
         SELECT pr.price_per_slot
         FROM "PricingRule" pr
         WHERE pr.field_type_id = ft.id
           AND pr.day_of_week = EXTRACT(ISODOW FROM ts.start_datetime AT TIME ZONE 'UTC')::int
           AND (ts.start_datetime AT TIME ZONE 'UTC')::time >= pr.start_time
           AND (ts.start_datetime AT TIME ZONE 'UTC')::time < pr.end_time
         ORDER BY pr.start_time DESC
         LIMIT 1
       ) pr_match ON TRUE
       WHERE f.id = $1
         AND ts.start_datetime >= $2::timestamptz
         AND ts.start_datetime < $3::timestamptz
       ORDER BY ts.start_datetime ASC`,
      [fieldId, startUtc, endUtc]
    );

    return res.rows;
  }

  async getById(id: number): Promise<TimeSlot | null> {
    const res = await this.db.query('SELECT * FROM "TimeSlot" WHERE id = $1', [id]);
    return res.rowCount > 0 ? res.rows[0] : null;
  }
}