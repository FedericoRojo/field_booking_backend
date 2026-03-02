import { PricingRule } from '../../domain/models/models';
import { IPricingRuleRepository } from '../../domain/pricingRule/PricingRuleRepository';

export function pricingRuleServiceFactory(repo: IPricingRuleRepository) {
  return {
    create: (pricingRule: Omit<PricingRule, 'id' | 'created_at'>): Promise<PricingRule> => repo.create(pricingRule),
    getById: (id: number): Promise<PricingRule | null> => repo.getById(id),
    getAll: (): Promise<PricingRule[]> => repo.getAll(),
    update: (id: number, updates: Partial<PricingRule>): Promise<PricingRule | null> => repo.update(id, updates),
    delete: (id: number): Promise<boolean> => repo.delete(id),
  };
}
