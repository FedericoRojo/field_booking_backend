import { Request, Response, NextFunction, RequestHandler } from 'express';
import { pool } from '../../infrastructure/db';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { buildAuthorizationUrl, exchangeCodeForTokens } from '../../infrastructure/payment/mercadoPagoOAuth';
import { signOAuthState, verifyOAuthState } from '../../utils/oauthState';
import { TenantProfileRepositorySQL } from '../../repositories/tenantProfile/TenantProfileRepositorySQL';
import { TenantPaymentConfigRepositorySQL } from '../../repositories/tenantPaymentConfig/TenantPaymentConfigRepositorySQL';

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

// ── Start (admin-only, behind normal tenant middlewares) ─────────────────────
// Returns the MercadoPago authorization URL as JSON; the frontend navigates to
// it with window.location.href. The tenant travels in a signed `state` because
// the OAuth callback URL is fixed and shared by all tenants.
export const startMercadoPagoOAuth: RequestHandler = async (req, res, next) => {
  try {
    const tenant = String(res.locals.tenant || '').trim().toLowerCase();
    if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
      res.status(400).json({ error: 'Invalid tenant' });
      return;
    }

    const url = buildAuthorizationUrl(signOAuthState(tenant));
    res.json({ url });
  } catch (err) {
    next(err);
  }
};

// ── Connection status (admin-only) ───────────────────────────────────────────
// Never returns tokens/secrets — only what the admin panel needs to render.
export const getMercadoPagoConnectionStatus: RequestHandler = async (req, res, next) => {
  try {
    const services = res.locals.services as ServiceLocator;
    const config = await services.tenantPaymentConfigService.getConfig();

    res.json({
      connected: Boolean(config?.mp_access_token),
      is_active: config?.is_active ?? false,
      mp_user_id: config?.mp_user_id ?? null,
      live_mode: config?.live_mode ?? null,
      expires_at: config?.mp_token_expires_at ?? null,
    });
  } catch (err) {
    next(err);
  }
};

// ── OAuth callback (self-contained, mounted BEFORE resolveTenant) ────────────
// MercadoPago redirects the admin's browser to a fixed URL, so the normal
// resolveTenant middleware can't determine the tenant from the hostname.
// The tenant is carried in the signed OAuth `state` parameter. Follows the
// same pattern as handleGoogleCallback / handleMercadoPagoWebhook.
export const handleMercadoPagoOAuthCallback = async (req: Request, res: Response, _next: NextFunction) => {
  const fallbackFrontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  let client: any = null;

  try {
    // 1. Verify the signed state and extract the tenant. An unsigned/tampered
    // state would let an attacker link their MP account to another tenant.
    const tenant = verifyOAuthState(String(req.query.state || ''));
    if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
      res.redirect(`${fallbackFrontendUrl}/admin/payments?mp=error&reason=invalid_state`);
      return;
    }

    // 2. Open DB connection early — we need TenantProfile.frontend_url even
    // for error redirects from here on.
    client = await pool.connect();
    await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

    const tenantProfileRepo = new TenantProfileRepositorySQL(client);
    const tenantProfile = await tenantProfileRepo.getProfile();
    const frontendUrl = tenantProfile?.frontend_url || fallbackFrontendUrl;

    // 3. The admin denied the authorization, or MP reported an error.
    if (req.query.error || !req.query.code) {
      res.redirect(`${frontendUrl}/admin/payments?mp=error&reason=denied`);
      return;
    }

    // 4. Exchange the code for the connected seller's tokens (server-to-server).
    const tokens = await exchangeCodeForTokens(String(req.query.code));

    // 5. Persist the credentials (repository encrypts sensitive fields).
    const configRepo = new TenantPaymentConfigRepositorySQL(client);
    await configRepo.upsertConfig({
      mp_access_token: tokens.access_token,
      mp_refresh_token: tokens.refresh_token,
      mp_user_id: tokens.user_id,
      mp_public_key: tokens.public_key,
      live_mode: tokens.live_mode,
      mp_token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      is_active: true,
      frontend_url: tenantProfile?.frontend_url ?? undefined,
      backend_url: process.env.BACKEND_URL ?? undefined,
      // App-level webhook secret shared by all OAuth-connected tenants (the
      // signature secret belongs to our MP application, not to each seller).
      mp_webhook_secret: process.env.MP_WEBHOOK_SECRET ?? undefined,
    });

    console.log(`[MP OAuth] Tenant "${tenant}" connected MercadoPago account ${tokens.user_id} (live_mode=${tokens.live_mode}).`);

    // 6. Back to the tenant's admin panel.
    res.redirect(`${frontendUrl}/admin/payments?mp=connected`);
  } catch (err) {
    console.error('[MP OAuth Callback] Error:', err);
    if (!res.headersSent) {
      res.redirect(`${fallbackFrontendUrl}/admin/payments?mp=error&reason=exchange_failed`);
    }
  } finally {
    if (client) client.release();
  }
};
