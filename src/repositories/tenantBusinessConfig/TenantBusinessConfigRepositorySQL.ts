import { TenantBusinessConfig } from '../../domain/models/models';
import { ITenantBusinessConfigRepository } from '../../domain/tenantBusinessConfig/ITenantBusinessConfigRepository';

// Singleton, igual que "TenantProfile": una sola fila con id fijo
// (CHECK (id = 1) en dbinit.js).
const SINGLETON_ID = 1;

export class TenantBusinessConfigRepositorySQL implements ITenantBusinessConfigRepository {
  constructor(private db: any) { }

  async getConfig(): Promise<TenantBusinessConfig | null> {
    const result = await this.db.query('SELECT * FROM "TenantBusinessConfig" WHERE id = $1', [SINGLETON_ID]);

    if (result.rows.length === 0) return null;
    return result.rows[0] as TenantBusinessConfig;
  }

  /**
   * Alta desde setupTenantProfile.ts y edición desde el panel admin
   * (PUT /tenant/business-config, que valida y manda los cuatro campos siempre,
   * con lo cual se comporta como un update total).
   *
   * Los campos que llegan undefined conservan el valor actual. Igual que en
   * TenantProfileRepositorySQL, el DO UPDATE usa los parámetros crudos y no
   * EXCLUDED para no arrastrar los defaults del INSERT a una actualización.
   */
  async upsertConfig(
    data: Partial<Omit<TenantBusinessConfig, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantBusinessConfig> {
    const result = await this.db.query(
      `INSERT INTO "TenantBusinessConfig" (
        id, min_booking_anticipation_minutes, max_booking_anticipation_days,
        min_cancellation_hours, deposit_percentage
      ) VALUES (
        $1, COALESCE($2, 60), COALESCE($3, 30), COALESCE($4, 24),
        -- deposit_percentage es NOT NULL y Postgres valida la fila propuesta ANTES de
        -- resolver el ON CONFLICT, así que el valor actual se resuelve acá y no en el
        -- DO UPDATE. En el alta (sin fila previa) queda NULL y el INSERT falla, que es
        -- lo correcto: el porcentaje de seña es obligatorio.
        COALESCE($5, (SELECT deposit_percentage FROM "TenantBusinessConfig" WHERE id = $1))
      )
      ON CONFLICT (id) DO UPDATE SET
        min_booking_anticipation_minutes = COALESCE($2, "TenantBusinessConfig".min_booking_anticipation_minutes),
        max_booking_anticipation_days    = COALESCE($3, "TenantBusinessConfig".max_booking_anticipation_days),
        min_cancellation_hours           = COALESCE($4, "TenantBusinessConfig".min_cancellation_hours),
        deposit_percentage               = COALESCE($5, "TenantBusinessConfig".deposit_percentage),
        updated_at                       = NOW()
      RETURNING *`,
      [
        SINGLETON_ID,
        data.min_booking_anticipation_minutes ?? null,
        data.max_booking_anticipation_days ?? null,
        data.min_cancellation_hours ?? null,
        data.deposit_percentage ?? null,
      ],
    );

    return result.rows[0] as TenantBusinessConfig;
  }
}
