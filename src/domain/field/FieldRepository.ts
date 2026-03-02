import { Field } from '../models/models';

export interface IFieldRepository {
    create(field: Omit<Field, 'id'>): Promise<Field>;
    getById(id: number): Promise<Field | null>;
    getAll(): Promise<Field[]>;
    update(id: number, updates: Partial<Field>): Promise<Field | null>;
    delete(id: number): Promise<boolean>;
}