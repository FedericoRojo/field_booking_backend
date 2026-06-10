import { ReservationRepositorySQL } from '../../../repositories/reservation/ReservationRepositorySQL';
import { createMockQueryRunner } from '../../helpers/mockQueryRunner';

describe('Max booking anticipation validation', () => {
  it('rejects a reservation when the slot starts beyond the max anticipation days', async () => {
    // TenantBusinessConfig says max_booking_anticipation_days = 7
    // We try to book a slot that starts in 30 days → should be rejected
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
    thirtyDaysFromNow.setHours(10, 0, 0, 0);

    const thirtyDaysEnd = new Date(thirtyDaysFromNow);
    thirtyDaysEnd.setHours(11, 0, 0, 0);

    const db = createMockQueryRunner([
      // 1. BEGIN
      { rows: [], rowCount: 0 },
      // 2. TenantBusinessConfig — max 7 days
      { rows: [{ max_booking_anticipation_days: 7, min_booking_anticipation_minutes: 0 }], rowCount: 1 },
      // 3. ROLLBACK
      { rows: [], rowCount: 0 },
    ]);

    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 1,
        start_datetime: thirtyDaysFromNow.toISOString(),
        end_datetime: thirtyDaysEnd.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Cannot reserve more than 7 days in advance');
  });
});
