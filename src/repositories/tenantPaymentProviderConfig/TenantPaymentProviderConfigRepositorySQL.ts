import { PaymentProviderEnum, TenantPaymentProviderConfig } from '../../domain/models/models';
import {
  ITenantPaymentProviderConfigRepository,
  TenantPaymentProviderConfigInput,
} from '../../domain/tenantPaymentProviderConfig/ITenantPaymentProviderConfigRepository';
import { encrypt } from '../../utils/crypto';
import { ENCRYPTED_COLUMNS, decryptPaymentConfigRow } from './paymentConfigEncryption';

export class TenantPaymentProviderConfigRepositorySQL implements ITenantPaymentProviderConfigRepository {
  constructor(private db: any) {}

  async getActiveConfig(): Promise<TenantPaymentProviderConfig | null> {
    const result = await this.db.query('SELECT * FROM "TenantPaymentProviderConfig" WHERE is_active LIMIT 1');
    if (result.rows.length === 0) return null;
    return decryptPaymentConfigRow(result.rows[0]);
  }

  async getConfigByProvider(provider: PaymentProviderEnum): Promise<TenantPaymentProviderConfig | null> {
    const result = await this.db.query(
      'SELECT * FROM "TenantPaymentProviderConfig" WHERE provider = $1 LIMIT 1',
      [provider],
    );
    if (result.rows.length === 0) return null;
    return decryptPaymentConfigRow(result.rows[0]);
  }

  async listConfigs(): Promise<TenantPaymentProviderConfig[]> {
    const result = await this.db.query('SELECT * FROM "TenantPaymentProviderConfig" ORDER BY provider');
    return result.rows.map((row: any) => decryptPaymentConfigRow(row));
  }

  async upsertConfig(
    provider: PaymentProviderEnum,
    config: TenantPaymentProviderConfigInput,
  ): Promise<TenantPaymentProviderConfig> {
    // Encrypt sensitive fields before storing
    const toStore: Record<string, any> = { ...config };
    for (const col of ENCRYPTED_COLUMNS) {
      if (toStore[col] !== undefined && toStore[col] !== null) {
        toStore[col] = encrypt(toStore[col] as string);
      }
    }

    // Only one gateway may be active (ux_payment_provider_single_active). Stand
    // the others down first, otherwise the unique index rejects the upsert.
    if (toStore.is_active === true) {
      await this.deactivateOtherProviders(provider);
    }

    // NULL means "leave as is": on insert it falls back to the column default,
    // on conflict it keeps the stored value.
    const params = [
      provider,
      toStore.access_token ?? null,
      toStore.refresh_token ?? null,
      toStore.webhook_secret ?? null,
      toStore.public_key ?? null,
      toStore.account_id ?? null,
      toStore.token_expires_at ?? null,
      toStore.live_mode ?? null,
      toStore.frontend_url ?? null,
      toStore.backend_url ?? null,
      toStore.is_active ?? null,
      toStore.extra !== undefined && toStore.extra !== null ? JSON.stringify(toStore.extra) : null,
    ];

    const result = await this.db.query(
      `INSERT INTO "TenantPaymentProviderConfig" (
        provider, access_token, refresh_token, webhook_secret, public_key,
        account_id, token_expires_at, live_mode, frontend_url, backend_url,
        is_active, extra
      ) VALUES (
        $1, $2, $3, COALESCE($4, ''), $5,
        $6, $7, $8, COALESCE($9, 'http://localhost:5173'), COALESCE($10, 'http://localhost:3001'),
        COALESCE($11, false), COALESCE($12, '{}'::jsonb)
      )
      ON CONFLICT (provider) DO UPDATE SET
        access_token     = COALESCE($2,  "TenantPaymentProviderConfig".access_token),
        refresh_token    = COALESCE($3,  "TenantPaymentProviderConfig".refresh_token),
        webhook_secret   = COALESCE($4,  "TenantPaymentProviderConfig".webhook_secret),
        public_key       = COALESCE($5,  "TenantPaymentProviderConfig".public_key),
        account_id       = COALESCE($6,  "TenantPaymentProviderConfig".account_id),
        token_expires_at = COALESCE($7,  "TenantPaymentProviderConfig".token_expires_at),
        live_mode        = COALESCE($8,  "TenantPaymentProviderConfig".live_mode),
        frontend_url     = COALESCE($9,  "TenantPaymentProviderConfig".frontend_url),
        backend_url      = COALESCE($10, "TenantPaymentProviderConfig".backend_url),
        is_active        = COALESCE($11, "TenantPaymentProviderConfig".is_active),
        extra            = COALESCE($12, "TenantPaymentProviderConfig".extra),
        updated_at       = NOW()
      RETURNING *`,
      params,
    );

    return decryptPaymentConfigRow(result.rows[0]);
  }

  async activateProvider(provider: PaymentProviderEnum): Promise<TenantPaymentProviderConfig | null> {
    // Order matters: deactivate first so the partial unique index is never
    // transiently violated by two active rows.
    await this.deactivateOtherProviders(provider);

    const result = await this.db.query(
      `UPDATE "TenantPaymentProviderConfig"
          SET is_active = true, updated_at = NOW()
        WHERE provider = $1
      RETURNING *`,
      [provider],
    );

    if (result.rows.length === 0) return null;
    return decryptPaymentConfigRow(result.rows[0]);
  }

  private async deactivateOtherProviders(provider: PaymentProviderEnum): Promise<void> {
    await this.db.query(
      `UPDATE "TenantPaymentProviderConfig"
          SET is_active = false, updated_at = NOW()
        WHERE provider <> $1 AND is_active`,
      [provider],
    );
  }
}
