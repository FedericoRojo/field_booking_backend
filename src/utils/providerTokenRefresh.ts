import { decrypt, encrypt } from './crypto';
import { getPaymentProviderDefinition, isSupportedPaymentProvider } from '../infrastructure/payment/paymentProviderRegistry';

// Refresh a bit before the actual expiry so a token can't expire mid-flow
// (e.g. between reading the config and creating a checkout).
const REFRESH_MARGIN_MS = 60 * 60 * 1000; // 1 hour

/**
 * Lazily refreshes a tenant's OAuth access token when it is about to expire.
 * Operates on the RAW (still encrypted) TenantPaymentProviderConfig row as read
 * from the database, and returns a raw row as well — callers keep decrypting it
 * exactly as before. The gateway's refresh call comes from the provider registry,
 * so this works for any OAuth gateway, not just MercadoPago.
 *
 * - `token_expires_at` NULL marks a legacy manually-pasted token (never
 *   expires): the helper is a no-op for those, preserving current behavior.
 * - Gateways may rotate the refresh token on every refresh (MercadoPago does —
 *   single use). Concurrent requests could both see an expired token and race to
 *   refresh with the same refresh_token; only the first call succeeds. The
 *   UPDATE below claims the row with `WHERE refresh_token = <value we read>`
 *   (same claim pattern as claimPendingPaymentForProcessing), and a loser
 *   re-reads the winner's freshly stored tokens instead of failing the request.
 * - On gateway/network failure the row is returned unchanged: the request must
 *   not 500 here — downstream calls will surface the problem and the next
 *   request retries the refresh.
 */
export async function ensureFreshAccessToken(dbClient: any, rawRow: any): Promise<any> {
  if (!rawRow || !rawRow.token_expires_at) return rawRow;

  if (!isSupportedPaymentProvider(rawRow.provider)) return rawRow;

  const oauth = getPaymentProviderDefinition(rawRow.provider).oauth;
  if (!oauth) return rawRow; // gateway configured with a static token

  const expiresAtMs = new Date(rawRow.token_expires_at).getTime();
  if (Number.isNaN(expiresAtMs) || Date.now() < expiresAtMs - REFRESH_MARGIN_MS) {
    return rawRow;
  }

  if (!rawRow.refresh_token) {
    console.warn(`[${rawRow.provider} OAuth] Access token expired but no refresh token stored — tenant must reconnect.`);
    return rawRow;
  }

  try {
    const tokens = await oauth.refreshAccessToken(decrypt(rawRow.refresh_token));
    const newExpiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

    const update = await dbClient.query(
      `UPDATE "TenantPaymentProviderConfig" SET
        access_token     = $1,
        refresh_token    = COALESCE($2, refresh_token),
        token_expires_at = $3,
        updated_at       = NOW()
      WHERE id = $4 AND refresh_token = $5
      RETURNING *`,
      [
        encrypt(tokens.access_token),
        tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
        newExpiresAt,
        rawRow.id,
        rawRow.refresh_token,
      ],
    );

    if (update.rows.length > 0) {
      console.log(`[${rawRow.provider} OAuth] Access token refreshed successfully.`);
      return update.rows[0];
    }
  } catch (err) {
    console.warn(`[${rawRow.provider} OAuth] Token refresh failed — continuing with the stored token:`, err);
  }

  // Either we lost the refresh race (rowCount 0) or our gateway call failed
  // because a concurrent request already consumed the refresh token. Re-read the
  // row: if a winner stored fresh tokens, use those.
  try {
    const fresh = await dbClient.query('SELECT * FROM "TenantPaymentProviderConfig" WHERE id = $1', [rawRow.id]);
    return fresh.rows[0] ?? rawRow;
  } catch {
    return rawRow;
  }
}
