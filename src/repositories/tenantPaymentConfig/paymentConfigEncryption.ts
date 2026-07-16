import { TenantPaymentConfig } from '../../domain/models/models';
import { decrypt } from '../../utils/crypto';

/**
 * Columns of TenantPaymentConfig that are stored encrypted in the database.
 * Single source of truth — every reader/writer of the table must use this list.
 */
export const ENCRYPTED_COLUMNS = ['mp_access_token', 'mp_webhook_secret', 'mp_refresh_token'] as const;

/**
 * Decrypts the sensitive fields of a raw TenantPaymentConfig row read from the database.
 */
export function decryptPaymentConfigRow(row: any): TenantPaymentConfig {
  const decrypted = { ...row };
  for (const col of ENCRYPTED_COLUMNS) {
    if (decrypted[col]) {
      decrypted[col] = decrypt(decrypted[col]);
    }
  }
  return decrypted as TenantPaymentConfig;
}
