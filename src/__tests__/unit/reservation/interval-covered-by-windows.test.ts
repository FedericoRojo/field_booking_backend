import { ReservationRepositorySQL } from '../../../repositories/reservation/ReservationRepositorySQL';
import { createMockQueryRunner } from '../../helpers/mockQueryRunner';

describe('ReservationRepositorySQL.intervalIsCoveredByWindows', () => {
  // We use createMockQueryRunner with an empty array since intervalIsCoveredByWindows
  // is a pure function that doesn't make any DB queries — it just needs a valid instance.
  const db = createMockQueryRunner([]);
  const repo = new ReservationRepositorySQL(db);

  it('returns true when a single window fully covers the interval', () => {
    const windows = [
      { start_datetime: '2026-06-08T08:00:00Z', end_datetime: '2026-06-08T18:00:00Z' },
    ];
    const intervalStart = new Date('2026-06-08T10:00:00Z');
    const intervalEnd = new Date('2026-06-08T11:00:00Z');

    expect(repo.intervalIsCoveredByWindows(windows, intervalStart, intervalEnd)).toBe(true);
  });

  it('returns true when interval exactly matches the window', () => {
    const windows = [
      { start_datetime: '2026-06-08T10:00:00Z', end_datetime: '2026-06-08T11:00:00Z' },
    ];
    const intervalStart = new Date('2026-06-08T10:00:00Z');
    const intervalEnd = new Date('2026-06-08T11:00:00Z');

    expect(repo.intervalIsCoveredByWindows(windows, intervalStart, intervalEnd)).toBe(true);
  });

  it('returns true when contiguous windows together cover the interval', () => {
    const windows = [
      { start_datetime: '2026-06-08T08:00:00Z', end_datetime: '2026-06-08T12:00:00Z' },
      { start_datetime: '2026-06-08T12:00:00Z', end_datetime: '2026-06-08T18:00:00Z' },
    ];
    const intervalStart = new Date('2026-06-08T10:00:00Z');
    const intervalEnd = new Date('2026-06-08T14:00:00Z');

    expect(repo.intervalIsCoveredByWindows(windows, intervalStart, intervalEnd)).toBe(true);
  });

  it('returns false when there is a gap between windows', () => {
    const windows = [
      { start_datetime: '2026-06-08T08:00:00Z', end_datetime: '2026-06-08T11:00:00Z' },
      // Gap from 11:00 to 13:00
      { start_datetime: '2026-06-08T13:00:00Z', end_datetime: '2026-06-08T18:00:00Z' },
    ];
    const intervalStart = new Date('2026-06-08T10:00:00Z');
    const intervalEnd = new Date('2026-06-08T14:00:00Z');

    expect(repo.intervalIsCoveredByWindows(windows, intervalStart, intervalEnd)).toBe(false);
  });

  it('returns false when interval starts before the first window', () => {
    const windows = [
      { start_datetime: '2026-06-08T10:00:00Z', end_datetime: '2026-06-08T18:00:00Z' },
    ];
    const intervalStart = new Date('2026-06-08T09:00:00Z');
    const intervalEnd = new Date('2026-06-08T11:00:00Z');

    expect(repo.intervalIsCoveredByWindows(windows, intervalStart, intervalEnd)).toBe(false);
  });

  it('returns false when interval ends after the last window', () => {
    const windows = [
      { start_datetime: '2026-06-08T08:00:00Z', end_datetime: '2026-06-08T12:00:00Z' },
    ];
    const intervalStart = new Date('2026-06-08T10:00:00Z');
    const intervalEnd = new Date('2026-06-08T14:00:00Z');

    expect(repo.intervalIsCoveredByWindows(windows, intervalStart, intervalEnd)).toBe(false);
  });

  it('returns false when no windows are provided', () => {
    const intervalStart = new Date('2026-06-08T10:00:00Z');
    const intervalEnd = new Date('2026-06-08T11:00:00Z');

    expect(repo.intervalIsCoveredByWindows([], intervalStart, intervalEnd)).toBe(false);
  });
});
