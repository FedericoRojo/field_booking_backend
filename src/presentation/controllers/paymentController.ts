import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentMethodId, PaymentStatusEnum, ReservationStatusEnum } from '../../domain/models/models';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Validates the MercadoPago HMAC-SHA256 webhook signature.
 * Returns `true` when the signature is valid, `false` otherwise.
 * Also returns `false` (with a console.warn) when the headers are absent
 * or malformed.
 */
function validateMercadoPagoSignature(req: Request, paymentId: string, secret: string): boolean {
  const xSignature = req.headers['x-signature'] as string;
  const xRequestId = req.headers['x-request-id'] as string;

  if (!xSignature || !xRequestId) {
    console.warn('Webhook received without signature headers, but MP_WEBHOOK_SECRET is set.');
    return false;
  }

  let ts = '';
  let v1 = '';
  for (const part of xSignature.split(',')) {
    const [key, value] = part.split('=');
    if (key === 'ts') ts = value;
    if (key === 'v1') v1 = value;
  }

  if (!ts || !v1) {
    console.warn('Malformed x-signature header.');
    return false;
  }

  const manifest = `id:${paymentId};request-id:${xRequestId};ts:${ts};`;
  const expectedSignature = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  if (expectedSignature !== v1) {
    console.error('Webhook signature validation failed!');
    return false;
  }

  return true;
}

/**
 * Applies the appropriate domain state changes based on the MercadoPago
 * payment status (`approved`, `rejected`, `cancelled`).
 */
async function handlePaymentStatusChange(
  paymentStatus: any,
  paymentRecord: any,
  paymentService: any,
  reservationService: any,
): Promise<void> {
  if (paymentStatus.status === 'approved') {
    await paymentService.paymentRepo.updatePaymentStatus(
      paymentRecord.id,
      PaymentStatusEnum.PAID,
      new Date().toISOString(),
    );

    const reservation = await reservationService.getById(paymentRecord.reservation_id);
    if (reservation && reservation.status === ReservationStatusEnum.PENDING) {
      await reservationService.update(reservation.id, { status: ReservationStatusEnum.CONFIRMED });

      const remainingBalance = Number(reservation.final_price) - Number(paymentRecord.amount);
      if (remainingBalance > 0) {
        await paymentService.paymentRepo.createPayment({
          reservation_id: reservation.id,
          amount: remainingBalance,
          paid_at: null,
          method_id: PaymentMethodId.CASH,
          status: PaymentStatusEnum.PENDING,
          external_reference: '',
        });
      }
    }
  } else if (paymentStatus.status === 'rejected' || paymentStatus.status === 'cancelled') {
    await paymentService.paymentRepo.updatePaymentStatus(paymentRecord.id, PaymentStatusEnum.FAILED);
    // Optional: cancel the reservation if payment fails permanently.
    // await reservationService.update(paymentRecord.reservation_id, { status: ReservationStatusEnum.CANCELLED });
  }
}

export const handleMercadoPagoWebhook = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id, type, data } = req.body;

    if (type !== 'payment' && !req.query['data.id']) {
      return res.status(200).send('Ignored'); // Acknowledge other notification types without action
    }

    const paymentId = data?.id || req.query['data.id'] || id;
    if (!paymentId) {
      return res.status(400).send('Missing payment ID');
    }

    // Signature validation (skipped when MP_WEBHOOK_SECRET is not configured)
    const secret = process.env.MP_WEBHOOK_SECRET;
    if (secret && !validateMercadoPagoSignature(req, paymentId, secret)) {
      return res.status(403).send('Invalid signature');
    }

    const { paymentService, reservationService } = (res.locals.services as ServiceLocator) as any;

    const paymentStatus = await paymentService.paymentProvider.verifyPayment(paymentId);
    const internalPaymentId = Number(paymentStatus.external_reference);

    if (!internalPaymentId || Number.isNaN(internalPaymentId)) {
      console.warn(`Webhook received for unknown external_reference: ${paymentStatus.external_reference}`);
      return res.status(200).send('OK');
    }

    const paymentRecord = await paymentService.paymentRepo.getPaymentById(internalPaymentId);
    if (!paymentRecord) {
      console.warn(`Payment record not found for ID: ${internalPaymentId}`);
      return res.status(200).send('OK');
    }

    if (paymentRecord.status === PaymentStatusEnum.PAID) {
      console.log(`Payment ${internalPaymentId} already marked as PAID, ignoring webhook.`);
      return res.status(200).send('OK');
    }

    await handlePaymentStatusChange(paymentStatus, paymentRecord, paymentService, reservationService);

    return res.status(200).send('OK');
  } catch (err) {
    console.error('Error handling MP Webhook:', err);
    next(err);
  }
};
