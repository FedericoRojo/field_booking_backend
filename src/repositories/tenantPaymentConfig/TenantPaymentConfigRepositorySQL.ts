import { TenantPaymentConfig } from '../../domain/models/models';
import { ITenantPaymentConfigRepository } from '../../domain/tenantPaymentConfig/ITenantPaymentConfigRepository';
import { encrypt, decrypt } from '../../utils/crypto';

/** Column names that store encrypted values in the database. */
const ENCRYPTED_COLUMNS = ['mp_access_token', 'mp_webhook_secret'] as const;

function decryptRow(row: any): TenantPaymentConfig {
  const decrypted = { ...row };
  for (const col of ENCRYPTED_COLUMNS) {
    if (decrypted[col]) {
      decrypted[col] = decrypt(decrypted[col]);
    }
  }
  return decrypted as TenantPaymentConfig;
}

export class TenantPaymentConfigRepositorySQL implements ITenantPaymentConfigRepository {
  constructor(private db: any) {}

  async getConfig(): Promise<TenantPaymentConfig | null> {
    const result = await this.db.query('SELECT * FROM "TenantPaymentConfig" LIMIT 1');
    if (result.rows.length === 0) return null;
    return decryptRow(result.rows[0]);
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

    const result = await this.db.query(
      `INSERT INTO "TenantPaymentConfig" (
        mp_access_token, mp_webhook_secret, frontend_url, backend_url,
        deposit_percentage, is_active
      ) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (id) DO UPDATE SET
        mp_access_token    = COALESCE(EXCLUDED.mp_access_token, "TenantPaymentConfig".mp_access_token),
        mp_webhook_secret  = COALESCE(EXCLUDED.mp_webhook_secret, "TenantPaymentConfig".mp_webhook_secret),
        frontend_url       = COALESCE(EXCLUDED.frontend_url, "TenantPaymentConfig".frontend_url),
        backend_url        = COALESCE(EXCLUDED.backend_url, "TenantPaymentConfig".backend_url),
        deposit_percentage = COALESCE(EXCLUDED.deposit_percentage, "TenantPaymentConfig".deposit_percentage),
        is_active          = COALESCE(EXCLUDED.is_active, "TenantPaymentConfig".is_active),
        updated_at         = NOW()
      RETURNING *`,
      [
        toStore.mp_access_token ?? null,
        toStore.mp_webhook_secret ?? null,
        toStore.frontend_url ?? 'http://localhost:5173',
        toStore.backend_url ?? 'http://localhost:3001',
        toStore.deposit_percentage ?? 50,
        toStore.is_active ?? false,
      ],
    );

    return decryptRow(result.rows[0]);
  }
}
