import { TenantBusinessConfig } from '../models/models';

export interface ITenantBusinessConfigRepository {
  getConfig(): Promise<TenantBusinessConfig | null>;
  upsertConfig(
    data: Partial<Omit<TenantBusinessConfig, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantBusinessConfig>;
}
