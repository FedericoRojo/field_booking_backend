import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  handleMercadoPagoWebhook,
  getPaymentsByReservation,
  updatePayment,
} from '../controllers/paymentController';
import {
  startMercadoPagoOAuth,
  getMercadoPagoConnectionStatus,
} from '../controllers/mercadoPagoOAuthController';

const paymentRouter = Router();

// Webhook handler is mounted globally in src/index.ts before tenant resolution middlewares
// MercadoPago OAuth callback is also mounted globally (fixed redirect URL, tenant in `state`)

// Admin endpoints
const authenticate = passport.authenticate('jwt', { session: false });
paymentRouter.get('/reservation/:reservationId', authenticate, requireAdmin, getPaymentsByReservation);
paymentRouter.patch('/:paymentId', authenticate, requireAdmin, updatePayment);

// MercadoPago OAuth (Connect) — admin links their MP account from the panel
paymentRouter.get('/mp/oauth/start', authenticate, requireAdmin, startMercadoPagoOAuth);
paymentRouter.get('/mp/status', authenticate, requireAdmin, getMercadoPagoConnectionStatus);

export default paymentRouter;
