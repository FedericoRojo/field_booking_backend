import { PricingRule } from '../models/models';

export interface IPricingRuleRepository {
  create(pricingRule: Omit<PricingRule, 'id' | 'created_at'>): Promise<PricingRule>;
  getById(id: number): Promise<PricingRule | null>;
  getAll(): Promise<PricingRule[]>;
  update(id: number, updates: Partial<PricingRule>): Promise<PricingRule | null>;
  delete(id: number): Promise<boolean>;
}
