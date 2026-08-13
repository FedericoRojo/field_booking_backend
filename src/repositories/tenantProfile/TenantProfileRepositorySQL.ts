import { TenantProfile } from '../../domain/models/models';
import {
  ITenantProfileRepository,
  UpdateTenantProfileData,
} from '../../domain/tenantProfile/ITenantProfileRepository';

// "TenantProfile" es una tabla singleton: una sola fila por schema de tenant,
// con id fijo (CHECK (id = 1) en dbinit.js). Todas las queries de acá abajo
// dependen de esa invariante.
const SINGLETON_ID = 1;

export class TenantProfileRepositorySQL implements ITenantProfileRepository {
  constructor(private db: any) { }

  async getProfile(): Promise<TenantProfile | null> {
    const result = await this.db.query('SELECT * FROM "TenantProfile" WHERE id = $1', [SINGLETON_ID]);

    if (result.rows.length === 0) return null;
    return result.rows[0] as TenantProfile;
  }

  /**
   * Alta/actualización parcial del perfil — la usa setupTenantProfile.ts.
   * Los campos que llegan undefined conservan el valor que ya estaba en la fila.
   *
   * El DO UPDATE usa los parámetros crudos y no EXCLUDED a propósito: EXCLUDED
   * trae el valor ya pasado por el default del INSERT (ej. timezone), así que
   * usarlo le pisaría el timezone a un tenant que no esté en Buenos Aires cada
   * vez que se actualiza sin especificarlo.
   */
  async upsertProfile(
    data: Partial<Omit<TenantProfile, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantProfile> {
    const result = await this.db.query(
      `INSERT INTO "TenantProfile" (
        id, name, logo_url, address, phone, timezone, frontend_url
      ) VALUES (
        $1,
        -- name es NOT NULL y Postgres valida la fila propuesta ANTES de resolver el
        -- ON CONFLICT, así que el valor actual se resuelve acá y no en el DO UPDATE.
        COALESCE($2, (SELECT name FROM "TenantProfile" WHERE id = $1)),
        $3, $4, $5, COALESCE($6, 'America/Argentina/Buenos_Aires'), $7
      )
      ON CONFLICT (id) DO UPDATE SET
        name         = COALESCE($2, "TenantProfile".name),
        logo_url     = COALESCE($3, "TenantProfile".logo_url),
        address      = COALESCE($4, "TenantProfile".address),
        phone        = COALESCE($5, "TenantProfile".phone),
        timezone     = COALESCE($6, "TenantProfile".timezone),
        frontend_url = COALESCE($7, "TenantProfile".frontend_url),
        updated_at   = NOW()
      RETURNING *`,
      [
        SINGLETON_ID,
        data.name ?? null,
        data.logo_url ?? null,
        data.address ?? null,
        data.phone ?? null,
        data.timezone ?? null,
        data.frontend_url ?? null,
      ],
    );

    return result.rows[0] as TenantProfile;
  }

  /**
   * Edición desde el panel admin (PUT /tenant/profile). A diferencia del upsert,
   * los valores son explícitos: mandar null en address/phone borra el campo.
   * No toca logo_url, timezone ni frontend_url — esos no se exponen por esa vía.
   */
  async updateProfile(data: UpdateTenantProfileData): Promise<TenantProfile> {
    const result = await this.db.query(
      `UPDATE "TenantProfile" SET
        name       = $2,
        address    = $3,
        phone      = $4,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
      [SINGLETON_ID, data.name, data.address, data.phone],
    );

    if (result.rows.length === 0) {
      throw new Error('No existe el perfil del tenant. Correr setupTenantProfile.ts para inicializarlo.');
    }

    return result.rows[0] as TenantProfile;
  }
}
