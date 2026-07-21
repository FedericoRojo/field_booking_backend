import { Router } from 'express';
import { handleMercadoPagoWebhook } from '../controllers/paymentController';
import { handleGoogleCallback } from '../controllers/authController';
import { handleMercadoPagoOAuthCallback } from '../controllers/mercadoPagoOAuthController';

// Routes mounted here do NOT go through resolveTenant/openDbConnection:
// the tenant is resolved from something other than the request hostname
// (a path param, or a signed OAuth `state`), so it must be reachable
// before/without those middlewares.
const noTenantResolvedRouter = Router();

// MercadoPago webhook: tenant comes from the URL path segment.
noTenantResolvedRouter.post('/payment/webhook/:tenant', handleMercadoPagoWebhook);

// Google OAuth callback: Google always redirects to this fixed URL,
// the tenant travels in the signed OAuth `state` param instead.
noTenantResolvedRouter.get('/auth/google/callback', handleGoogleCallback);

// MercadoPago OAuth callback: same reasoning as above.
noTenantResolvedRouter.get('/payment/mp/oauth/callback', handleMercadoPagoOAuthCallback);

export default noTenantResolvedRouter;
