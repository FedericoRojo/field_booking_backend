import { IAvailabilityRepository } from '../../domain/availability/AvailabilityRepository';
import { Availability } from '../../domain/models/models';

export function availabilityServiceFactory(repo: IAvailabilityRepository) {
    return {
        getById: (id: number): Promise<Availability | null> => repo.getById(id),
        getAll: (options?: { page?: number; pageSize?: number }): Promise<Availability[]> => repo.getAll(options),
        create: (availability: Omit<Availability, 'id'>): Promise<Availability> => repo.create(availability),
        update: (id: number, updates: Partial<Availability>): Promise<Availability | null> => repo.update(id, updates),
        delete: (id: number): Promise<boolean> => repo.delete(id)
    };
}