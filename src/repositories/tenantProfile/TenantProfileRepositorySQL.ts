import { TenantProfile } from '../../domain/models/models';
import { ITenantProfileRepository } from '../../domain/tenantProfile/ITenantProfileRepository';

export class TenantProfileRepositorySQL implements ITenantProfileRepository {
  constructor(private db: any) { }

  async getProfile(): Promise<TenantProfile | null> {
    const result = await this.db.query('SELECT * FROM "TenantProfile" LIMIT 1');

    if (result.rows.length === 0) return null;
    return result.rows[0] as TenantProfile;
  }

  async upsertProfile(
    data: Partial<Omit<TenantProfile, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantProfile> {
    const result = await this.db.query(
      `INSERT INTO "TenantProfile" (
        name, logo_url, address, phone, timezone, frontend_url
      ) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (id) DO UPDATE SET
        name         = COALESCE(EXCLUDED.name, "TenantProfile".name),
        logo_url     = COALESCE(EXCLUDED.logo_url, "TenantProfile".logo_url),
        address      = COALESCE(EXCLUDED.address, "TenantProfile".address),
        phone        = COALESCE(EXCLUDED.phone, "TenantProfile".phone),
        timezone     = COALESCE(EXCLUDED.timezone, "TenantProfile".timezone),
        frontend_url = COALESCE(EXCLUDED.frontend_url, "TenantProfile".frontend_url),
        updated_at   = NOW()
      RETURNING *`,
      [
        data.name ?? null,
        data.logo_url ?? null,
        data.address ?? null,
        data.phone ?? null,
        data.timezone ?? 'America/Argentina/Buenos_Aires',
        data.frontend_url ?? null,
      ],
    );

    return result.rows[0] as TenantProfile;
  }
}
