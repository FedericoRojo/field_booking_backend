import { decrypt, encrypt } from './crypto';
import { refreshAccessToken } from '../infrastructure/payment/mercadoPagoOAuth';

// Refresh a bit before the actual expiry so a token can't expire mid-flow
// (e.g. between reading the config and creating an MP preference).
const REFRESH_MARGIN_MS = 60 * 60 * 1000; // 1 hour

/**
 * Lazily refreshes the tenant's MercadoPago OAuth access token when it is
 * about to expire. Operates on the RAW (still encrypted) TenantPaymentConfig
 * row as read from the database, and returns a raw row as well — callers keep
 * decrypting it exactly as before.
 *
 * - `mp_token_expires_at` NULL marks a legacy manually-pasted token (never
 *   expires): the helper is a no-op for those, preserving current behavior.
 * - MP rotates the refresh token on every refresh (single use). Concurrent
 *   requests could both see an expired token and race to refresh with the
 *   same refresh_token; only the first MP call succeeds. The UPDATE below
 *   claims the row with `WHERE mp_refresh_token = <value we read>` (same
 *   claim pattern as claimPendingPaymentForProcessing), and a loser re-reads
 *   the winner's freshly stored tokens instead of failing the request.
 * - On MP/network failure the row is returned unchanged: the request must not
 *   500 here — downstream MP calls will surface the problem and the next
 *   request retries the refresh.
 */
export async function ensureFreshMpAccessToken(dbClient: any, rawRow: any): Promise<any> {
  if (!rawRow || !rawRow.mp_token_expires_at) return rawRow;

  const expiresAtMs = new Date(rawRow.mp_token_expires_at).getTime();
  if (Number.isNaN(expiresAtMs) || Date.now() < expiresAtMs - REFRESH_MARGIN_MS) {
    return rawRow;
  }

  if (!rawRow.mp_refresh_token) {
    console.warn('[MP OAuth] Access token expired but no refresh token stored — tenant must reconnect MercadoPago.');
    return rawRow;
  }

  try {
    const tokens = await refreshAccessToken(decrypt(rawRow.mp_refresh_token));
    const newExpiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

    const update = await dbClient.query(
      `UPDATE "TenantPaymentConfig" SET
        mp_access_token     = $1,
        mp_refresh_token    = COALESCE($2, mp_refresh_token),
        mp_token_expires_at = $3,
        updated_at          = NOW()
      WHERE id = $4 AND mp_refresh_token = $5
      RETURNING *`,
      [
        encrypt(tokens.access_token),
        tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
        newExpiresAt,
        rawRow.id,
        rawRow.mp_refresh_token,
      ],
    );

    if (update.rows.length > 0) {
      console.log('[MP OAuth] Access token refreshed successfully.');
      return update.rows[0];
    }
  } catch (err) {
    console.warn('[MP OAuth] Token refresh failed — continuing with the stored token:', err);
  }

  // Either we lost the refresh race (rowCount 0) or our MP call failed because
  // a concurrent request already consumed the refresh token. Re-read the row:
  // if a winner stored fresh tokens, use those.
  try {
    const fresh = await dbClient.query('SELECT * FROM "TenantPaymentConfig" WHERE id = $1', [rawRow.id]);
    return fresh.rows[0] ?? rawRow;
  } catch {
    return rawRow;
  }
}
