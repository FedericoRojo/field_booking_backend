import { MercadoPagoConfig, OAuth } from 'mercadopago';

// Platform-level MercadoPago application credentials (one MP app for the whole
// platform, registered once in MP Developers). The per-tenant tokens obtained
// through this module are stored in each tenant's TenantPaymentProviderConfig.
function getOAuthEnv() {
  const clientId = process.env.MP_CLIENT_ID;
  const clientSecret = process.env.MP_CLIENT_SECRET;
  const redirectUri = process.env.MP_OAUTH_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error('MP_CLIENT_ID, MP_CLIENT_SECRET and MP_OAUTH_REDIRECT_URI must be defined to use MercadoPago OAuth');
  }

  return { clientId, clientSecret, redirectUri };
}

export interface MercadoPagoOAuthTokens {
  access_token: string;
  refresh_token: string | null;
  expires_in: number;          // seconds until access_token expires
  user_id: string | null;      // MP account ID of the connected seller
  public_key: string | null;
  live_mode: boolean;
}

function toTokens(response: any): MercadoPagoOAuthTokens {
  if (!response?.access_token) {
    throw new Error('MercadoPago OAuth response did not include an access_token');
  }
  return {
    access_token: response.access_token,
    refresh_token: response.refresh_token ?? null,
    expires_in: response.expires_in ?? 0,
    user_id: response.user_id != null ? String(response.user_id) : null,
    public_key: response.public_key ?? null,
    live_mode: response.live_mode ?? false,
  };
}

// The OAuth client needs a MercadoPagoConfig instance; for authorization-code
// and refresh flows the relevant credentials travel in the request body, so
// the client_secret doubles as the config access token per the SDK examples.
function getOAuthClient(): OAuth {
  const { clientSecret } = getOAuthEnv();
  return new OAuth(new MercadoPagoConfig({ accessToken: clientSecret }));
}

/**
 * Builds the MercadoPago authorization URL the admin's browser is redirected to.
 * `state` must be a signed value produced by signOAuthState (utils/oauthState.ts).
 */
export function buildAuthorizationUrl(state: string): string {
  const { clientId, redirectUri } = getOAuthEnv();
  return getOAuthClient().getAuthorizationURL({
    options: {
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
    },
  });
}

/**
 * Exchanges the authorization `code` (from the OAuth callback) for the
 * connected seller's tokens.
 *
 * ⚠️ MercadoPago always returns a live_mode:true (production) token unless the
 * request includes `test_token: true` — this is true even when the
 * authorizing account is one of MP's own test users. Set MP_OAUTH_TEST_MODE=true
 * (env) while testing with test users; turn it off before connecting real
 * tenants, since it forces every connection on the deployment into test mode.
 */
export async function exchangeCodeForTokens(code: string): Promise<MercadoPagoOAuthTokens> {
  const { clientId, clientSecret, redirectUri } = getOAuthEnv();
  const body: Record<string, unknown> = {
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
  };
  if (process.env.MP_OAUTH_TEST_MODE === 'true') {
    body.test_token = true;
  }
  const response = await getOAuthClient().create({ body: body as Parameters<OAuth['create']>[0]['body'] });
  return toTokens(response);
}

/**
 * Refreshes an expired/expiring access token.
 * ⚠️ MP rotates the refresh token on every refresh (single use) — callers must
 * persist BOTH the new access_token and the new refresh_token atomically.
 */
export async function refreshAccessToken(refreshToken: string): Promise<MercadoPagoOAuthTokens> {
  const { clientId, clientSecret } = getOAuthEnv();
  const response = await getOAuthClient().refresh({
    body: {
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    },
  });
  return toTokens(response);
}
