import { FieldTypeDurationPrice } from '../models/models';

export interface IFieldTypeDurationPriceRepository {
  create(input: Omit<FieldTypeDurationPrice, 'id'>): Promise<FieldTypeDurationPrice>;
  getById(id: number): Promise<FieldTypeDurationPrice | null>;
  getAll(fieldTypeId?: number): Promise<FieldTypeDurationPrice[]>;
  update(id: number, updates: Partial<Omit<FieldTypeDurationPrice, 'id'>>): Promise<FieldTypeDurationPrice | null>;
  delete(id: number): Promise<boolean>;
}
