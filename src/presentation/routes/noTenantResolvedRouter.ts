import { Router } from 'express';
import { handlePaymentWebhook } from '../controllers/paymentController';
import { handleGoogleCallback } from '../controllers/authController';
import { makePaymentProviderOAuthCallback } from '../controllers/paymentProviderOAuthController';
import { PaymentProviderEnum } from '../../domain/models/models';

// Routes mounted here do NOT go through resolveTenant/openDbConnection:
// the tenant is resolved from something other than the request hostname
// (a path param, or a signed OAuth `state`), so it must be reachable
// before/without those middlewares.
const noTenantResolvedRouter = Router();

// Payment gateway webhooks: tenant and gateway come from the URL path.
noTenantResolvedRouter.post('/payment/webhook/:provider/:tenant', handlePaymentWebhook);

// Legacy webhook URL, from before the app supported more than one gateway.
// Payments created back then carry it as their notification_url, so it has to
// keep working; it resolves to MercadoPago.
noTenantResolvedRouter.post('/payment/webhook/:tenant', handlePaymentWebhook);

// Google OAuth callback: Google always redirects to this fixed URL,
// the tenant travels in the signed OAuth `state` param instead.
noTenantResolvedRouter.get('/auth/google/callback', handleGoogleCallback);

// MercadoPago OAuth callback: same reasoning as above. The path is registered
// in MP Developers (MP_OAUTH_REDIRECT_URI must match it char-for-char), so it
// stays MercadoPago-specific — each gateway registers its own callback URL.
noTenantResolvedRouter.get(
  '/payment/mp/oauth/callback',
  makePaymentProviderOAuthCallback(PaymentProviderEnum.MERCADO_PAGO),
);

export default noTenantResolvedRouter;
