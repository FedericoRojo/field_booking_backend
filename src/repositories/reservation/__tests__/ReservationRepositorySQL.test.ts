import { ReservationRepositorySQL } from '../ReservationRepositorySQL';
import { QueryRunner } from '../../../infrastructure/db/adapter';

describe('ReservationRepositorySQL.createInterval', () => {
  let dbMock: jest.Mocked<QueryRunner>;
  let repository: ReservationRepositorySQL;

  beforeEach(() => {
    dbMock = {
      query: jest.fn(),
    };
    repository = new ReservationRepositorySQL(dbMock);
    
    // Fix system time so "past interval" check is deterministic
    jest.useFakeTimers().setSystemTime(new Date('2026-05-17T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const setupMockDb = (
    fieldExists: boolean,
    availabilities: Array<{id: number, start_datetime: string, end_datetime: string}>,
    hasConflict: boolean,
    insertedReservation: any = { id: 1 }
  ) => {
    dbMock.query.mockImplementation(async (queryText: string, params?: any[]) => {
      if (queryText === 'BEGIN' || queryText === 'COMMIT' || queryText === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      if (queryText.includes('SELECT id FROM "Field"')) {
        return { rowCount: fieldExists ? 1 : 0, rows: fieldExists ? [{ id: params![0] }] : [] };
      }
      if (queryText.includes('SELECT id, start_datetime, end_datetime')) {
        return { rowCount: availabilities.length, rows: availabilities };
      }
      if (queryText.includes('SELECT 1\n         FROM "Reservation" r')) {
        return { rowCount: hasConflict ? 1 : 0, rows: hasConflict ? [{ '?column?': 1 }] : [] };
      }
      if (queryText.includes('INSERT INTO "Reservation"')) {
        return { rowCount: 1, rows: [insertedReservation] };
      }
      return { rowCount: 0, rows: [] };
    });
  };

  const basePayload = {
    user_id: 1,
    field_id: 1,
    start_datetime: '2026-05-20T10:00:00.000Z',
    end_datetime: '2026-05-20T11:00:00.000Z',
    final_price: 100,
    status: 'CONFIRMED' as const,
  };

  const defaultAvailability = {
    id: 10,
    start_datetime: '2026-05-20T08:00:00.000Z',
    end_datetime: '2026-05-20T22:00:00.000Z',
  };

  describe('A. Happy Path', () => {
    it('should successfully create a reservation when interval is free and within window', async () => {
      setupMockDb(true, [defaultAvailability], false, { id: 123, ...basePayload });
      
      const result = await repository.createInterval(basePayload);
      
      expect(result.id).toBe(123);
      expect(dbMock.query).toHaveBeenCalledWith('BEGIN');
      expect(dbMock.query).toHaveBeenCalledWith('COMMIT');
    });
  });

  describe('B & C. Conflicts & Overlaps', () => {
    it('should throw "Interval not available" if database query detects a conflict (Exact Match, Pending Conflict, etc.)', async () => {
      setupMockDb(true, [defaultAvailability], true); // hasConflict = true

      await expect(repository.createInterval(basePayload)).rejects.toThrow('Interval not available');
      expect(dbMock.query).toHaveBeenCalledWith('ROLLBACK');
    });

    it('should NOT throw if database detects NO conflict (Cancelled slots, Adjacent bookings)', async () => {
      setupMockDb(true, [defaultAvailability], false); // hasConflict = false
      const result = await repository.createInterval(basePayload);
      expect(result).toBeDefined();
    });
  });

  describe('D. Availability Window Constraints', () => {
    it('should throw "Requested interval is outside availability windows" if no availabilities found', async () => {
      setupMockDb(true, [], false);
      await expect(repository.createInterval(basePayload)).rejects.toThrow('Requested interval is outside availability windows');
      expect(dbMock.query).toHaveBeenCalledWith('ROLLBACK');
    });

    it('should throw if interval is completely outside availability window', async () => {
      const windowOutside = {
        id: 11,
        start_datetime: '2026-05-20T12:00:00.000Z',
        end_datetime: '2026-05-20T18:00:00.000Z',
      };
      setupMockDb(true, [windowOutside], false);
      await expect(repository.createInterval(basePayload)).rejects.toThrow('Requested interval is outside availability windows');
    });

    it('should throw if interval is partially outside availability window (ends after window)', async () => {
      const windowPartial = {
        id: 12,
        start_datetime: '2026-05-20T09:00:00.000Z',
        end_datetime: '2026-05-20T10:30:00.000Z',
      };
      setupMockDb(true, [windowPartial], false);
      await expect(repository.createInterval(basePayload)).rejects.toThrow('Requested interval is outside availability windows');
    });

    it('should throw if interval falls in a gap between two windows', async () => {
      const window1 = {
        id: 13,
        start_datetime: '2026-05-20T08:00:00.000Z',
        end_datetime: '2026-05-20T09:00:00.000Z',
      };
      const window2 = {
        id: 14,
        start_datetime: '2026-05-20T11:00:00.000Z',
        end_datetime: '2026-05-20T12:00:00.000Z',
      };
      // Payload is 10:00 to 11:00 -> exactly in the gap
      setupMockDb(true, [window1, window2], false);
      await expect(repository.createInterval(basePayload)).rejects.toThrow('Requested interval is outside availability windows');
    });

    it('should succeed if interval is covered exactly by contiguous windows', async () => {
      const window1 = {
        id: 13,
        start_datetime: '2026-05-20T08:00:00.000Z',
        end_datetime: '2026-05-20T10:30:00.000Z',
      };
      const window2 = {
        id: 14,
        start_datetime: '2026-05-20T10:30:00.000Z',
        end_datetime: '2026-05-20T12:00:00.000Z',
      };
      setupMockDb(true, [window1, window2], false);
      
      const result = await repository.createInterval(basePayload);
      expect(result).toBeDefined();
    });
  });

  describe('E. Edge Cases & Validation Errors', () => {
    it('should throw "Cannot reserve a past interval" if start_datetime is in the past', async () => {
      // System time is mocked to 2026-05-17T00:00:00.000Z
      const pastPayload = { ...basePayload, start_datetime: '2026-05-16T10:00:00.000Z', end_datetime: '2026-05-16T11:00:00.000Z' };
      setupMockDb(true, [defaultAvailability], false);
      
      await expect(repository.createInterval(pastPayload)).rejects.toThrow('Cannot reserve a past interval');
      // Should not even query DB
      expect(dbMock.query).not.toHaveBeenCalled();
    });

    it('should throw "Invalid interval range" if end is before start', async () => {
      const invalidPayload = { ...basePayload, start_datetime: '2026-05-20T11:00:00.000Z', end_datetime: '2026-05-20T10:00:00.000Z' };
      await expect(repository.createInterval(invalidPayload)).rejects.toThrow('Invalid interval range');
    });

    it('should throw "Invalid interval range" if end is exactly equal to start', async () => {
      const invalidPayload = { ...basePayload, start_datetime: '2026-05-20T10:00:00.000Z', end_datetime: '2026-05-20T10:00:00.000Z' };
      await expect(repository.createInterval(invalidPayload)).rejects.toThrow('Invalid interval range');
    });

    it('should throw "Field not found" if database returns no field', async () => {
      setupMockDb(false, [defaultAvailability], false);
      await expect(repository.createInterval(basePayload)).rejects.toThrow('Field not found');
      expect(dbMock.query).toHaveBeenCalledWith('ROLLBACK');
    });
  });
});
