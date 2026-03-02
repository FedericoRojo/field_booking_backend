import { IFieldTypeRepository } from '../../domain/field/FieldTypeRepository.js';
import { FieldType } from '../../domain/models/models.js';

export function fieldTypeServiceFactory(repo: IFieldTypeRepository){
    return {
        getById: (id: number): Promise<FieldType | null> => repo.getById(id),
        getAll:  (): Promise<FieldType[]>           => repo.getAll(),
        create:  (fieldType: Omit<FieldType, 'id'>): Promise<FieldType>  => repo.create(fieldType),
        update:  (id: number, fieldType: Partial<FieldType>): Promise<FieldType|null> => repo.update(id, fieldType),
        delete:  (id: number): Promise<boolean> => repo.delete(id)
    }
}