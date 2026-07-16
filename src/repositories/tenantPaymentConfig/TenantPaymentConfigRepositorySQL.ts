import { TenantPaymentConfig } from '../../domain/models/models';
import { ITenantPaymentConfigRepository } from '../../domain/tenantPaymentConfig/ITenantPaymentConfigRepository';
import { encrypt } from '../../utils/crypto';
import { ENCRYPTED_COLUMNS, decryptPaymentConfigRow } from './paymentConfigEncryption';

export class TenantPaymentConfigRepositorySQL implements ITenantPaymentConfigRepository {
  constructor(private db: any) {}

  async getConfig(): Promise<TenantPaymentConfig | null> {
    const result = await this.db.query('SELECT * FROM "TenantPaymentConfig" LIMIT 1');
    if (result.rows.length === 0) return null;
    return decryptPaymentConfigRow(result.rows[0]);
  }

  async upsertConfig(
    config: Partial<Omit<TenantPaymentConfig, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<TenantPaymentConfig> {
    // Encrypt sensitive fields before storing
    const toStore = { ...config };
    for (const col of ENCRYPTED_COLUMNS) {
      if (toStore[col] !== undefined && toStore[col] !== null) {
        (toStore as any)[col] = encrypt(toStore[col] as string);
      }
    }

    const params = [
      toStore.mp_access_token ?? null,
      toStore.mp_webhook_secret ?? null,
      toStore.mp_refresh_token ?? null,
      toStore.mp_user_id ?? null,
      toStore.mp_public_key ?? null,
      toStore.mp_token_expires_at ?? null,
      toStore.live_mode ?? null,
      toStore.frontend_url ?? null,
      toStore.backend_url ?? null,
      toStore.is_active ?? null,
    ];

    // The table holds a single config row per tenant schema. A plain
    // INSERT ... ON CONFLICT (id) never conflicts (id is SERIAL and not
    // supplied), so it would insert duplicates — update the existing row
    // explicitly instead.
    const existing = await this.db.query('SELECT id FROM "TenantPaymentConfig" LIMIT 1');

    let result;
    if (existing.rows.length > 0) {
      result = await this.db.query(
        `UPDATE "TenantPaymentConfig" SET
          mp_access_token     = COALESCE($1, mp_access_token),
          mp_webhook_secret   = COALESCE($2, mp_webhook_secret),
          mp_refresh_token    = COALESCE($3, mp_refresh_token),
          mp_user_id          = COALESCE($4, mp_user_id),
          mp_public_key       = COALESCE($5, mp_public_key),
          mp_token_expires_at = COALESCE($6, mp_token_expires_at),
          live_mode           = COALESCE($7, live_mode),
          frontend_url        = COALESCE($8, frontend_url),
          backend_url         = COALESCE($9, backend_url),
          is_active           = COALESCE($10, is_active),
          updated_at          = NOW()
        WHERE id = $11
        RETURNING *`,
        [...params, existing.rows[0].id],
      );
    } else {
      result = await this.db.query(
        `INSERT INTO "TenantPaymentConfig" (
          mp_access_token, mp_webhook_secret, mp_refresh_token, mp_user_id,
          mp_public_key, mp_token_expires_at, live_mode, frontend_url, backend_url,
          is_active
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10, false))
        RETURNING *`,
        [
          toStore.mp_access_token ?? null,
          toStore.mp_webhook_secret ?? '', // column is NOT NULL DEFAULT ''
          ...params.slice(2, 7),
          toStore.frontend_url ?? 'http://localhost:5173',
          toStore.backend_url ?? 'http://localhost:3001',
          toStore.is_active ?? null,
        ],
      );
    }

    return decryptPaymentConfigRow(result.rows[0]);
  }
}
