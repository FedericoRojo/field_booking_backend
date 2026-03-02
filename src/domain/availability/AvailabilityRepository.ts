import { Availability } from '../models/models';

export interface IAvailabilityRepository {
    create(availability: Omit<Availability, 'id'>): Promise<Availability>;
    getById(id: number): Promise<Availability | null>;
    getAll(options?: { page?: number; pageSize?: number }): Promise<Availability[]>;
    update(id: number, updates: Partial<Availability>): Promise<Availability | null>;
    delete(id: number): Promise<boolean>;
}