import { ReservationRepositorySQL } from '../../../repositories/reservation/ReservationRepositorySQL';
import { createMockQueryRunner } from '../../helpers/mockQueryRunner';

describe('Reservation duration validation', () => {
  it('rejects a reservation with a duration not configured for the field type', async () => {
    // Field type only allows 60-minute slots, but we request a 45-minute slot
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);

    const tomorrowEnd = new Date(tomorrow);
    tomorrowEnd.setMinutes(tomorrowEnd.getMinutes() + 45); // 45 minutes — not allowed

    const db = createMockQueryRunner([
      // 1. BEGIN
      { rows: [], rowCount: 0 },
      // 2. TenantBusinessConfig
      { rows: [{ max_booking_anticipation_days: 30, min_booking_anticipation_minutes: 0 }], rowCount: 1 },
      // 3. Field lookup — field_type_id = 1
      { rows: [{ id: 1, field_type_id: 1 }], rowCount: 1 },
      // 4. FieldTypeDurationPrice — only 60-minute slots allowed
      { rows: [{ slot_duration_minutes: 60 }], rowCount: 1 },
      // 5. ROLLBACK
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
    ).rejects.toThrow(/Invalid reservation duration.*45.*Allowed durations.*60/);
  });

  it('rejects a reservation when the field does not exist', async () => {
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
      // 3. Field lookup — not found
      { rows: [], rowCount: 0 },
      // 4. ROLLBACK
      { rows: [], rowCount: 0 },
    ]);

    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 999,
        start_datetime: tomorrow.toISOString(),
        end_datetime: tomorrowEnd.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Field not found');
  });
});
