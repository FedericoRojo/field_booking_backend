import { TenantProfile } from '../models/models';

export interface ITenantProfileRepository {
  getProfile(): Promise<TenantProfile | null>;
  upsertProfile(
    data: Partial<Omit<TenantProfile, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantProfile>;
}
