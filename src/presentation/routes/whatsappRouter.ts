import { Router } from 'express';
import { receiveWhatsAppWebhook, verifyWhatsAppWebhook } from '../controllers/whatsappController';
import { verifyWhatsappSignature } from '../../middlewares/verifyWhatsappSignature';

const router = Router();

router.get('/webhook', verifyWhatsAppWebhook);
router.post('/webhook', verifyWhatsappSignature, receiveWhatsAppWebhook);

export default router;
