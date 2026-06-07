import { TenantBusinessConfig } from '../../domain/models/models';
import { ITenantBusinessConfigRepository } from '../../domain/tenantBusinessConfig/ITenantBusinessConfigRepository';

export class TenantBusinessConfigRepositorySQL implements ITenantBusinessConfigRepository {
  constructor(private db: any) {}

  async getConfig(): Promise<TenantBusinessConfig | null> {
    const result = await this.db.query('SELECT * FROM "TenantBusinessConfig" LIMIT 1');
    if (result.rows.length === 0) return null;
    return result.rows[0] as TenantBusinessConfig;
  }

  async upsertConfig(
    data: Partial<Omit<TenantBusinessConfig, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantBusinessConfig> {
    const result = await this.db.query(
      `INSERT INTO "TenantBusinessConfig" (
        min_booking_anticipation_minutes, max_booking_anticipation_days,
        min_cancellation_hours, deposit_percentage
      ) VALUES ($1, $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET
        min_booking_anticipation_minutes = COALESCE(EXCLUDED.min_booking_anticipation_minutes, "TenantBusinessConfig".min_booking_anticipation_minutes),
        max_booking_anticipation_days    = COALESCE(EXCLUDED.max_booking_anticipation_days,    "TenantBusinessConfig".max_booking_anticipation_days),
        min_cancellation_hours           = COALESCE(EXCLUDED.min_cancellation_hours,           "TenantBusinessConfig".min_cancellation_hours),
        deposit_percentage               = COALESCE(EXCLUDED.deposit_percentage,               "TenantBusinessConfig".deposit_percentage),
        updated_at                       = NOW()
      RETURNING *`,
      [
        data.min_booking_anticipation_minutes ?? 60,
        data.max_booking_anticipation_days ?? 30,
        data.min_cancellation_hours ?? 24,
        data.deposit_percentage ?? 50,
      ],
    );

    return result.rows[0] as TenantBusinessConfig;
  }
}
