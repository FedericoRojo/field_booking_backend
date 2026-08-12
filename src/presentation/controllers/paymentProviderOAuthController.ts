import { Request, Response, NextFunction, RequestHandler } from 'express';
import { pool } from '../../infrastructure/db';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentProviderEnum } from '../../domain/models/models';
import {
  getPaymentProviderDefinition,
  isSupportedPaymentProvider,
  PAYMENT_PROVIDERS,
  SUPPORTED_PAYMENT_PROVIDERS,
} from '../../infrastructure/payment/paymentProviderRegistry';
import { signOAuthState, verifyOAuthState } from '../../utils/oauthState';
import { TenantProfileRepositorySQL } from '../../repositories/tenantProfile/TenantProfileRepositorySQL';
import { TenantPaymentProviderConfigRepositorySQL } from '../../repositories/tenantPaymentProviderConfig/TenantPaymentProviderConfigRepositorySQL';

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/** Reads and validates the `:provider` path param. */
function readProviderParam(req: Request, res: Response): PaymentProviderEnum | null {
  const provider = String(req.params.provider || '').trim().toLowerCase();
  if (!isSupportedPaymentProvider(provider)) {
    res.status(400).json({
      error: `Unsupported payment provider: "${provider}"`,
      supported: SUPPORTED_PAYMENT_PROVIDERS,
    });
    return null;
  }
  return provider;
}

// ── Start (admin-only, behind normal tenant middlewares) ─────────────────────
// Returns the gateway's authorization URL as JSON; the frontend navigates to it
// with window.location.href. The tenant travels in a signed `state` because the
// OAuth callback URL is fixed and shared by all tenants.
export const startPaymentProviderOAuth: RequestHandler = async (req, res, next) => {
  try {
    const provider = readProviderParam(req, res);
    if (!provider) return;

    const tenant = String(res.locals.tenant || '').trim().toLowerCase();
    if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
      res.status(400).json({ error: 'Invalid tenant' });
      return;
    }

    const oauth = getPaymentProviderDefinition(provider).oauth;
    if (!oauth) {
      res.status(400).json({ error: `Provider "${provider}" is not configured through OAuth` });
      return;
    }

    const url = oauth.buildAuthorizationUrl(signOAuthState(tenant));
    res.json({ url });
  } catch (err) {
    next(err);
  }
};

// ── Connection status (admin-only) ───────────────────────────────────────────
// One entry per supported gateway, so the admin panel can render them all.
// Never returns tokens/secrets — only what the panel needs.
export const getPaymentProvidersStatus: RequestHandler = async (req, res, next) => {
  try {
    const services = res.locals.services as ServiceLocator;
    const configs = await services.tenantPaymentProviderConfigService.listConfigs();
    const byProvider = new Map(configs.map((config) => [config.provider, config]));

    res.json(
      SUPPORTED_PAYMENT_PROVIDERS.map((provider) => {
        const config = byProvider.get(provider);
        return {
          provider,
          display_name: PAYMENT_PROVIDERS[provider].displayName,
          connected: Boolean(config?.access_token),
          is_active: config?.is_active ?? false,
          account_id: config?.account_id ?? null,
          live_mode: config?.live_mode ?? null,
          expires_at: config?.token_expires_at ?? null,
        };
      }),
    );
  } catch (err) {
    next(err);
  }
};

// ── Activate a gateway (admin-only) ──────────────────────────────────────────
// A tenant charges through exactly one gateway; this switches which one.
export const activatePaymentProvider: RequestHandler = async (req, res, next) => {
  try {
    const provider = readProviderParam(req, res);
    if (!provider) return;

    const services = res.locals.services as ServiceLocator;
    const config = await services.tenantPaymentProviderConfigService.getConfigByProvider(provider);

    if (!config || !config.access_token) {
      res.status(400).json({ message: `No hay credenciales guardadas para "${provider}". Conectá la cuenta primero.` });
      return;
    }

    const activated = await services.tenantPaymentProviderConfigService.activateProvider(provider);
    res.json({
      provider,
      is_active: activated?.is_active ?? false,
    });
  } catch (err) {
    next(err);
  }
};

// ── OAuth callback (self-contained, mounted BEFORE resolveTenant) ────────────
// Gateways redirect the admin's browser to a fixed URL, so the normal
// resolveTenant middleware can't determine the tenant from the hostname.
// The tenant is carried in the signed OAuth `state` parameter. Follows the
// same pattern as handleGoogleCallback / handlePaymentWebhook.
//
// Each gateway registers its own callback URL on its side, so there is one
// mounted route per gateway — but they all share this handler.
export function makePaymentProviderOAuthCallback(provider: PaymentProviderEnum) {
  return async (req: Request, res: Response, _next: NextFunction) => {
    const fallbackFrontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const errorRedirect = (baseUrl: string, reason: string) =>
      `${baseUrl}/admin/payments?provider=${provider}&connection=error&reason=${reason}`;
    let client: any = null;

    try {
      // 1. Verify the signed state and extract the tenant. An unsigned/tampered
      // state would let an attacker link their account to another tenant.
      const tenant = verifyOAuthState(String(req.query.state || ''));
      if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
        res.redirect(errorRedirect(fallbackFrontendUrl, 'invalid_state'));
        return;
      }

      // 2. Open DB connection early — we need TenantProfile.frontend_url even
      // for error redirects from here on.
      client = await pool.connect();
      await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

      const tenantProfileRepo = new TenantProfileRepositorySQL(client);
      const tenantProfile = await tenantProfileRepo.getProfile();
      const frontendUrl = tenantProfile?.frontend_url || fallbackFrontendUrl;

      // 3. The admin denied the authorization, or the gateway reported an error.
      if (req.query.error || !req.query.code) {
        res.redirect(errorRedirect(frontendUrl, 'denied'));
        return;
      }

      const oauth = getPaymentProviderDefinition(provider).oauth;
      if (!oauth) {
        res.redirect(errorRedirect(frontendUrl, 'oauth_not_supported'));
        return;
      }

      // 4. Exchange the code for the connected seller's tokens (server-to-server).
      const tokens = await oauth.exchangeCodeForTokens(String(req.query.code));

      // 5. Persist the credentials (repository encrypts sensitive fields).
      // is_active: true also stands down any other gateway — one active at a time.
      const configRepo = new TenantPaymentProviderConfigRepositorySQL(client);
      await configRepo.upsertConfig(provider, {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        account_id: tokens.account_id,
        public_key: tokens.public_key,
        live_mode: tokens.live_mode,
        token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        is_active: true,
        frontend_url: tenantProfile?.frontend_url ?? undefined,
        backend_url: process.env.BACKEND_URL ?? undefined,
        // App-level webhook secret shared by all OAuth-connected tenants (the
        // signature secret belongs to our application, not to each seller).
        webhook_secret: process.env.MP_WEBHOOK_SECRET ?? undefined,
      });

      console.log(`[${provider} OAuth] Tenant "${tenant}" connected account ${tokens.account_id} (live_mode=${tokens.live_mode}).`);

      // 6. Back to the tenant's admin panel.
      res.redirect(`${frontendUrl}/admin/payments?provider=${provider}&connection=connected`);
    } catch (err) {
      console.error(`[${provider} OAuth Callback] Error:`, err);
      if (!res.headersSent) {
        res.redirect(errorRedirect(fallbackFrontendUrl, 'exchange_failed'));
      }
    } finally {
      if (client) client.release();
    }
  };
}
