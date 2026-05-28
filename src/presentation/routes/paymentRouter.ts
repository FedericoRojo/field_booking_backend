import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  handleMercadoPagoWebhook,
  getPaymentsByReservation,
  updatePayment,
} from '../controllers/paymentController';

const paymentRouter = Router();

// MercadoPago webhook (no auth — called by MercadoPago servers)
paymentRouter.post('/webhook', handleMercadoPagoWebhook);

// Admin endpoints
const authenticate = passport.authenticate('jwt', { session: false });
paymentRouter.get('/reservation/:reservationId', authenticate, requireAdmin, getPaymentsByReservation);
paymentRouter.patch('/:paymentId', authenticate, requireAdmin, updatePayment);

export default paymentRouter;
