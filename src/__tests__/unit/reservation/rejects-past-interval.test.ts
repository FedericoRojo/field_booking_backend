import { ReservationRepositorySQL } from '../../../repositories/reservation/ReservationRepositorySQL';
import { createMockQueryRunner } from '../../helpers/mockQueryRunner';

describe('Reservation date range validation', () => {
  it('rejects a reservation with start datetime in the past', async () => {
    const pastDate = new Date();
    pastDate.setHours(pastDate.getHours() - 1);

    const pastDateEnd = new Date(pastDate);
    pastDateEnd.setMinutes(pastDateEnd.getMinutes() + 60);

    const db = createMockQueryRunner([]);
    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 1,
        start_datetime: pastDate.toISOString(),
        end_datetime: pastDateEnd.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Cannot reserve a past interval');
  });

  it('rejects a reservation where end is before start', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(11, 0, 0, 0);

    const beforeTomorrow = new Date(tomorrow);
    beforeTomorrow.setHours(10, 0, 0, 0);

    const db = createMockQueryRunner([]);
    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 1,
        start_datetime: tomorrow.toISOString(),
        end_datetime: beforeTomorrow.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Invalid interval range');
  });

  it('rejects a reservation where start equals end', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);

    const db = createMockQueryRunner([]);
    const repo = new ReservationRepositorySQL(db);

    await expect(
      repo.createInterval({
        user_id: 1,
        field_id: 1,
        start_datetime: tomorrow.toISOString(),
        end_datetime: tomorrow.toISOString(),
        final_price: 5000,
        status: 'PENDING' as any,
        source: 'WEB' as any,
      }),
    ).rejects.toThrow('Invalid interval range');
  });
});
