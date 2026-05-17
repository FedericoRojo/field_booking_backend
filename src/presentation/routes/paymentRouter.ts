import { Router } from 'express';
import { handleMercadoPagoWebhook } from '../controllers/paymentController';

const paymentRouter = Router();

paymentRouter.post('/webhook', handleMercadoPagoWebhook);

export default paymentRouter;
