import { IReservationRepository } from '../../domain/reservation/ReservationRepository';

export function reservationServiceFactory(repo: IReservationRepository) {
  return {
    create: (payload: any) => repo.create(payload),
    createInterval: (payload: any) => repo.createInterval(payload),
    getBookedIntervalsByFieldAndRange: (fieldId: number, startUtc: string, endUtc: string) =>
      repo.getBookedIntervalsByFieldAndRange(fieldId, startUtc, endUtc),
    getById: (id: number) => repo.getById(id),
    getAll: () => repo.getAll(),
    getAllByUser: (userId: number) => repo.getAllByUser(userId),
    getAdminSchedule: (startUtc: string, endUtc: string) => repo.getAdminSchedule(startUtc, endUtc),
    update: (id: number, updates: any) => repo.update(id, updates),
    delete: (id: number) => repo.delete(id),
    cancelStalePendingReservations: (timeoutMinutes: number) => repo.cancelStalePendingReservations(timeoutMinutes)
  };
}
