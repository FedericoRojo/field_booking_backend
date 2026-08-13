import { TenantProfile } from '../models/models';

/** Campos editables desde el panel admin. null borra el valor. */
export interface UpdateTenantProfileData {
  name: string;
  address: string | null;
  phone: string | null;
}

export interface ITenantProfileRepository {
  getProfile(): Promise<TenantProfile | null>;
  /** Alta/actualización parcial (script de setup): undefined conserva el valor actual. */
  upsertProfile(
    data: Partial<Omit<TenantProfile, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantProfile>;
  /** Edición del panel admin: valores explícitos, null borra. */
  updateProfile(data: UpdateTenantProfileData): Promise<TenantProfile>;
}
