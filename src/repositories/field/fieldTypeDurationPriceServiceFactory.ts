import { IFieldTypeDurationPriceRepository } from '../../domain/field/FieldTypeDurationPriceRepository';

export function fieldTypeDurationPriceServiceFactory(repo: IFieldTypeDurationPriceRepository) {
  return {
    create: (input: any) => repo.create(input),
    getById: (id: number) => repo.getById(id),
    getAll: (fieldTypeId?: number) => repo.getAll(fieldTypeId),
    update: (id: number, updates: any) => repo.update(id, updates),
    delete: (id: number) => repo.delete(id),
  };
}
