import { TenantPaymentProviderConfig } from '../../domain/models/models';
import { decrypt } from '../../utils/crypto';

/**
 * Columns of TenantPaymentProviderConfig that are stored encrypted in the database.
 * Single source of truth — every reader/writer of the table must use this list.
 */
export const ENCRYPTED_COLUMNS = ['access_token', 'refresh_token', 'webhook_secret'] as const;

/**
 * Decrypts the sensitive fields of a raw TenantPaymentProviderConfig row read from the database.
 */
export function decryptPaymentConfigRow(row: any): TenantPaymentProviderConfig {
  const decrypted = { ...row };
  for (const col of ENCRYPTED_COLUMNS) {
    if (decrypted[col]) {
      decrypted[col] = decrypt(decrypted[col]);
    }
  }
  return decrypted as TenantPaymentProviderConfig;
}
