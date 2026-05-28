import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentMethodId, PaymentStatusEnum, ReservationStatusEnum } from '../../domain/models/models';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function verifyWebhookSignature(req: Request, secret: string): boolean {
  const xSignature = req.headers['x-signature'] as string;
  const xRequestId = req.headers['x-request-id'] as string;

  // Extraemos el data.id (Webhook) o id (IPN)
  const queryDataId = (req.query['data.id'] || req.query['id']) as string | undefined;

  if (!xSignature) {
    console.log('[Webhook] Falta header x-signature.');
    return false;
  }

  let ts = '';
  let v1 = '';

  // Parseamos el header x-signature
  for (const part of xSignature.split(',')) {
    const [key, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (key.trim() === 'ts') ts = value.trim();
    if (key.trim() === 'v1') v1 = value.trim();
  }

  if (!ts || !v1) {
    console.log('[Webhook] El header x-signature no contiene ts o v1 válidos.');
    return false;
  }

  // CONSTRUCCIÓN DINÁMICA DEL MANIFEST SEGÚN LA DOCUMENTACIÓN
  let manifest = '';

  // 1. Si hay ID, lo agregamos. Si no hay, lo omitimos por completo.
  if (queryDataId) {
    manifest += `id:${queryDataId};`;
  }

  // 2. Si hay request-id, lo agregamos. Si no hay, lo omitimos.
  if (xRequestId) {
    manifest += `request-id:${xRequestId};`;
  }

  // 3. El ts es obligatorio según el template
  manifest += `ts:${ts};`;

  console.log(`[Webhook] Manifest construido: "${manifest}"`);

  // Calculamos el HMAC SHA256
  const expectedHash = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const match = expectedHash === v1;

  console.log(`[Webhook] Validación HMAC: ${match ? '✅ MATCH' : '❌ FALLÓ'}`);

  return match;
}

async function fetchMpPaymentStatus(
  paymentId: string,
  paymentProvider: any,
): Promise<{ status: string; external_reference: string; id: string } | null> {
  try {
    return await paymentProvider.verifyPayment(paymentId);
  } catch (mpError: any) {
    const statusCode = mpError?.status ?? mpError?.cause?.[0]?.code;
    if (statusCode === 404 || mpError?.error === 'not_found') {
      console.warn(`[Webhook] MP payment ID "${paymentId}" not found — ignoring.`);
      return null;
    }
    // Wrap plain MP error objects so they log correctly
    throw new Error(typeof mpError === 'object' ? JSON.stringify(mpError) : String(mpError));
  }
}

async function resolveInternalPaymentRecord(
  paymentStatus: { external_reference: string },
  paymentRepo: any,
): Promise<any | null | false> {
  const internalPaymentId = Number(paymentStatus.external_reference);
  if (!internalPaymentId || Number.isNaN(internalPaymentId)) {
    console.warn(`[Webhook] Unknown external_reference: "${paymentStatus.external_reference}"`);
    return null;
  }
  const paymentRecord = await paymentRepo.getPaymentById(internalPaymentId);
  if (!paymentRecord) {
    console.warn(`[Webhook] No DB record found for internal payment ID: ${internalPaymentId}`);
    return null;
  }
  if (paymentRecord.status === PaymentStatusEnum.PAID) {
    console.log(`[Webhook] Payment ${internalPaymentId} already PAID — ignoring duplicate.`);
    return false;
  }
  return paymentRecord;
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
      return res.status(200).send('Ignored');
    }

    const paymentId = String(data?.id ?? req.query['data.id'] ?? id ?? '');
    if (!paymentId) {
      return res.status(400).send('Missing payment ID');
    }

    const secret = process.env.MP_WEBHOOK_SECRET;
    if (secret && !verifyWebhookSignature(req, secret)) {
      return res.status(400).send('Invalid signature');
    }

    const { paymentService, reservationService } = (res.locals.services as ServiceLocator) as any;

    const paymentStatus = await fetchMpPaymentStatus(paymentId, paymentService.paymentProvider);
    if (!paymentStatus) return res.status(200).send('OK');

    const paymentRecord = await resolveInternalPaymentRecord(paymentStatus, paymentService.paymentRepo);
    if (paymentRecord === null || paymentRecord === false) return res.status(200).send('OK');

    await handlePaymentStatusChange(paymentStatus, paymentRecord, paymentService, reservationService);

    return res.status(200).send('OK');
  } catch (err) {
    console.error('Error handling MP Webhook:', err);
    next(err);
  }
};

// ---------------------------------------------------------------------------
// Admin endpoints
// ---------------------------------------------------------------------------

/**
 * GET /payment/reservation/:reservationId
 * Returns all payments associated with a given reservation. Admin-only.
 */
export const getPaymentsByReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const reservationId = Number(req.params.reservationId);
    if (!reservationId || Number.isNaN(reservationId)) {
      return res.status(400).json({ message: 'Invalid reservation ID' });
    }

    const { paymentService } = res.locals.services as ServiceLocator;
    const payments = await paymentService.paymentRepo.getPaymentsByReservationId(reservationId);

    return res.json(payments);
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH /payment/:paymentId
 * Updates a payment's status. Currently supports PENDING → PAID.
 * Admin-only.
 */
export const updatePayment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const paymentId = Number(req.params.paymentId);
    if (!paymentId || Number.isNaN(paymentId)) {
      return res.status(400).json({ message: 'Invalid payment ID' });
    }

    const { status } = req.body as { status?: string };
    if (!status) {
      return res.status(400).json({ message: 'status is required' });
    }

    const { paymentService } = res.locals.services as ServiceLocator;
    const payment = await paymentService.paymentRepo.getPaymentById(paymentId);

    if (!payment) {
      return res.status(404).json({ message: 'Payment not found' });
    }

    // Only allow PENDING → PAID transition for now
    if (status === PaymentStatusEnum.PAID) {
      if (payment.status !== PaymentStatusEnum.PENDING) {
        return res.status(400).json({ message: 'Only PENDING payments can be marked as PAID' });
      }

      const updated = await paymentService.paymentRepo.updatePaymentStatus(
        paymentId,
        PaymentStatusEnum.PAID,
        new Date().toISOString(),
      );

      return res.json(updated);
    }

    return res.status(400).json({ message: `Unsupported status transition: ${status}` });
  } catch (err) {
    next(err);
  }
};
