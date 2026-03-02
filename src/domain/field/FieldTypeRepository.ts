import {FieldType} from '../models/models';

export interface IFieldTypeRepository {
    create (fieldType: Omit<FieldType, 'id'>): Promise<FieldType>;
    getById(id: number): Promise<FieldType | null>;
    getAll(): Promise<FieldType[]>;
    update(id: number, updates: Partial<FieldType>): Promise<FieldType | null>;
    delete(id: number): Promise<boolean>;
}