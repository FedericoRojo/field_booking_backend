import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  getPaymentsByReservation,
  updatePayment,
} from '../controllers/paymentController';
import {
  startPaymentProviderOAuth,
  getPaymentProvidersStatus,
  activatePaymentProvider,
} from '../controllers/paymentProviderOAuthController';

const paymentRouter = Router();

// Webhook handler is mounted globally in src/app.ts before tenant resolution middlewares
// Payment gateway OAuth callbacks are also mounted globally (fixed redirect URL, tenant in `state`)

// Admin endpoints
const authenticate = passport.authenticate('jwt', { session: false });
paymentRouter.get('/reservation/:reservationId', authenticate, requireAdmin, getPaymentsByReservation);
paymentRouter.patch('/:paymentId', authenticate, requireAdmin, updatePayment);

// Payment gateways — admin connects an account from the panel and picks which
// gateway is active. `/providers` must be declared before `/:paymentId` would
// ever shadow it; it doesn't here since that one is a PATCH.
paymentRouter.get('/providers', authenticate, requireAdmin, getPaymentProvidersStatus);
paymentRouter.get('/providers/:provider/oauth/start', authenticate, requireAdmin, startPaymentProviderOAuth);
paymentRouter.post('/providers/:provider/activate', authenticate, requireAdmin, activatePaymentProvider);

export default paymentRouter;
