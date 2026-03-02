import { TimeSlot, TimeSlotWithPrice } from '../models/models';

export interface ITimeSlotRepository {
    getByFieldType: (fieldTypeID: number) => Promise<TimeSlotWithPrice[]>;
    getByFieldAndRange: (fieldId: number, startUtc: string, endUtc: string) => Promise<any[]>;
    getById: (id: number) => Promise<TimeSlot | null>;
    //getByField: (fieldId: number) =>  Promise<TimeSlot[]>;
}
