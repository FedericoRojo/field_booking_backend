import { ITimeSlotRepository } from '../../domain/timeSlot/TimeSlotRepository';

export function timeSlotServiceFactory(repo: ITimeSlotRepository) {
  return {
    getByFieldType: (fieldTypeID: number) => repo.getByFieldType(fieldTypeID),
    getByFieldAndRange: (fieldId: number, startUtc: string, endUtc: string) =>
      repo.getByFieldAndRange(fieldId, startUtc, endUtc),
    getById: (id: number) => repo.getById(id),
    //getByField: (fieldId: number) => repo.getAllByField(fieldId),
  };
}
