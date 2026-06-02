import { TenantPaymentConfig } from '../models/models';

export interface ITenantPaymentConfigRepository {
  getConfig(): Promise<TenantPaymentConfig | null>;
  upsertConfig(config: Partial<Omit<TenantPaymentConfig, 'id' | 'created_at' | 'updated_at'>>): Promise<TenantPaymentConfig>;
}
