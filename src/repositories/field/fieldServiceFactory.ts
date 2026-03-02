import { IFieldRepository } from '../../domain/field/FieldRepository';
import { Field } from '../../domain/models/models';

export function fieldServiceFactory(repo: IFieldRepository) {
    return {
        getById: (id: number): Promise<Field | null> => repo.getById(id),
        getAll: (): Promise<Field[]> => repo.getAll(),
        create: (field: Omit<Field, 'id'>): Promise<Field> => repo.create(field),
        update: (id: number, updates: Partial<Field>): Promise<Field | null> => repo.update(id, updates),
        delete: (id: number): Promise<boolean> => repo.delete(id)
    };
}