import { ReservationRepositorySQL } from '../../../repositories/reservation/ReservationRepositorySQL';
import { createMockQueryRunner } from '../../helpers/mockQueryRunner';

describe('Booking anticipation validation', () => {
  it('rejects a reservation when the slot starts before the minimum anticipation window', async () => {
    // TenantBusinessConfig says min_booking_anticipation_minutes = 120 (2 hours)
    // We try to book a slot that starts in 30 minutes → should be rejected
    const thirtyMinutesFromNow = new Date();
    thirtyMinutesFromNow.setMinutes(thirtyMinutesFromNow.getMinutes() + 30);

    const thirtyMinutesEnd = new Date(thirtyMinutesFromNow);
    thirtyMinutesEnd.setMinutes(thirtyMinutesEnd.getMinutes() + 60);

    const db = createMockQueryRunner([
      // 1. BEGIN
      { rows: [], rowCount: 0 },
      // 2. TenantBusinessConfig — minimum 120 minutes anticipation
      { rows: [{ max_booking_anticipation_days: 30, min_booking_anticipation_minutes: 120 }], rowCount: 1 },
      // 3. ROLLBACK (because of anticipation error)
      { rows: [], rowCount: 0 },
    ]);

    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 1,
        start_datetime: thirtyMinutesFromNow.toISOString(),
        end_datetime: thirtyMinutesEnd.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Cannot reserve less than 120 minutes in advance');
  });

  it('allows a reservation when the slot starts after the minimum anticipation window', async () => {
    // TenantBusinessConfig says min_booking_anticipation_minutes = 60 (1 hour)
    // We try to book a slot that starts in 3 hours → should be allowed
    const threeHoursFromNow = new Date();
    threeHoursFromNow.setHours(threeHoursFromNow.getHours() + 3);

    const threeHoursEnd = new Date(threeHoursFromNow);
    threeHoursEnd.setMinutes(threeHoursEnd.getMinutes() + 60);

    // Availability window covers the slot
    const availStart = new Date(threeHoursFromNow);
    availStart.setHours(availStart.getHours() - 1);
    const availEnd = new Date(threeHoursEnd);
    availEnd.setHours(availEnd.getHours() + 1);

    const db = createMockQueryRunner([
      // 1. BEGIN
      { rows: [], rowCount: 0 },
      // 2. TenantBusinessConfig
      { rows: [{ max_booking_anticipation_days: 30, min_booking_anticipation_minutes: 60 }], rowCount: 1 },
      // 3. Field lookup
      { rows: [{ id: 1, field_type_id: 1 }], rowCount: 1 },
      // 4. FieldTypeDurationPrice
      { rows: [{ slot_duration_minutes: 60 }], rowCount: 1 },
      // 5. Availability
      { rows: [{ id: 100, start_datetime: availStart.toISOString(), end_datetime: availEnd.toISOString() }], rowCount: 1 },
      // 6. Conflict check — no conflict
      { rows: [], rowCount: 0 },
      // 7. INSERT Reservation
      {
        rows: [{
          id: 42,
          user_id: 1,
          field_id: 1,
          availability_id: 100,
          start_datetime: threeHoursFromNow.toISOString(),
          end_datetime: threeHoursEnd.toISOString(),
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
      start_datetime: threeHoursFromNow.toISOString(),
      end_datetime: threeHoursEnd.toISOString(),
      final_price: 5000,
      status: 'PENDING' as any,
      source: 'WEB' as any,
    });

    expect(result).toBeDefined();
    expect(result.id).toBe(42);
  });
});
