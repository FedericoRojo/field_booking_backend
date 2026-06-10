import { ReservationRepositorySQL } from '../../../repositories/reservation/ReservationRepositorySQL';
import { createMockQueryRunner } from '../../helpers/mockQueryRunner';

describe('Reservation overlap validation', () => {
  it('rejects a reservation when another non-cancelled reservation overlaps the same field and time', async () => {
    // The createInterval query flow in order:
    // 1. BEGIN
    // 2. SELECT TenantBusinessConfig (anticipation check)
    // 3. SELECT Field FOR UPDATE (duration validation)
    // 4. SELECT FieldTypeDurationPrice (duration validation)
    // 5. SELECT Availability (resolve availability)
    // 6. SELECT 1 FROM Reservation (conflict check) ← THIS returns a row = OVERLAP
    // 7. ROLLBACK (because of the error)

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);

    const tomorrowEnd = new Date(tomorrow);
    tomorrowEnd.setHours(11, 0, 0, 0);

    const db = createMockQueryRunner([
      // 1. BEGIN
      { rows: [], rowCount: 0 },
      // 2. TenantBusinessConfig
      { rows: [{ max_booking_anticipation_days: 30, min_booking_anticipation_minutes: 0 }], rowCount: 1 },
      // 3. Field lookup
      { rows: [{ id: 1, field_type_id: 1 }], rowCount: 1 },
      // 4. FieldTypeDurationPrice
      { rows: [{ slot_duration_minutes: 60 }], rowCount: 1 },
      // 5. Availability — window covers the interval
      { rows: [{ id: 100, start_datetime: tomorrow.toISOString(), end_datetime: tomorrowEnd.toISOString() }], rowCount: 1 },
      // 6. Conflict check — THERE IS an overlap
      { rows: [{ '?column?': 1 }], rowCount: 1 },
      // 7. ROLLBACK
      { rows: [], rowCount: 0 },
    ]);

    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 1,
        start_datetime: tomorrow.toISOString(),
        end_datetime: tomorrowEnd.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Interval not available');
  });

  it('allows a reservation on adjacent but non-overlapping slot', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(11, 0, 0, 0);

    const tomorrowEnd = new Date(tomorrow);
    tomorrowEnd.setHours(12, 0, 0, 0);

    // Availability from 08:00 to 18:00
    const availStart = new Date(tomorrow);
    availStart.setHours(8, 0, 0, 0);
    const availEnd = new Date(tomorrow);
    availEnd.setHours(18, 0, 0, 0);

    const db = createMockQueryRunner([
      // 1. BEGIN
      { rows: [], rowCount: 0 },
      // 2. TenantBusinessConfig
      { rows: [{ max_booking_anticipation_days: 30, min_booking_anticipation_minutes: 0 }], rowCount: 1 },
      // 3. Field lookup
      { rows: [{ id: 1, field_type_id: 1 }], rowCount: 1 },
      // 4. FieldTypeDurationPrice
      { rows: [{ slot_duration_minutes: 60 }], rowCount: 1 },
      // 5. Availability — large window
      { rows: [{ id: 100, start_datetime: availStart.toISOString(), end_datetime: availEnd.toISOString() }], rowCount: 1 },
      // 6. Conflict check — NO overlap
      { rows: [], rowCount: 0 },
      // 7. INSERT Reservation
      {
        rows: [{
          id: 42,
          user_id: 1,
          field_id: 1,
          availability_id: 100,
          start_datetime: tomorrow.toISOString(),
          end_datetime: tomorrowEnd.toISOString(),
          final_price: 5000,
          status: 'PENDING',
          source: 'WEB',
          created_at: new Date().toISOString(),
        }],
        rowCount: 1,
      },
      // 8. COMMIT
      { rows: [], rowCount: 0 },
    ]);

    const repo = new ReservationRepositorySQL(db);

    const result = await repo.createInterval({
      user_id: 1,
      field_id: 1,
      start_datetime: tomorrow.toISOString(),
      end_datetime: tomorrowEnd.toISOString(),
      final_price: 5000,
      status: 'PENDING' as any,
      source: 'WEB' as any,
    });

    expect(result).toBeDefined();
    expect(result.id).toBe(42);
  });
});
