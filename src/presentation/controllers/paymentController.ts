import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentMethodId, PaymentStatusEnum, ReservationStatusEnum, PaymentTypeEnum } from '../../domain/models/models';
import { pool } from '../../infrastructure/db';
import { MercadoPagoProvider } from '../../infrastructure/payment/MercadoPagoProvider';
import { decrypt } from '../../utils/crypto';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

/** Columns in TenantPaymentConfig that are stored encrypted in the DB. */
const ENCRYPTED_COLUMNS = ['mp_access_token', 'mp_webhook_secret'] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/**
 * Parses the tenant-prefixed external_reference (`tenant:paymentId`).
 * Returns null if the format is invalid.
 */
function parseTenantExternalReference(externalRef: string): { tenant: string; paymentId: number } | null {
  const separatorIndex = externalRef.indexOf(':');
  if (separatorIndex === -1) return null;

  const tenant = externalRef.slice(0, separatorIndex);
  const paymentId = Number(externalRef.slice(separatorIndex + 1));

  if (!tenant || !paymentId || Number.isNaN(paymentId)) return null;

  return { tenant, paymentId };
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
  // Parse tenant-prefixed external_reference
  const parsed = parseTenantExternalReference(paymentStatus.external_reference);
  const internalPaymentId = parsed?.paymentId ?? Number(paymentStatus.external_reference);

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
export async function handlePaymentStatusChange(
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
          type: PaymentTypeEnum.DEPOSIT
        });
      }
    }
  } else if (paymentStatus.status === 'rejected' || paymentStatus.status === 'cancelled') {
    await paymentService.paymentRepo.updatePaymentStatus(paymentRecord.id, PaymentStatusEnum.FAILED);
  }
}

/**
 * POST /payment/webhook/:tenant
 *
 * MercadoPago webhook handler. This endpoint does NOT go through the normal
 * resolveTenant + openDbConnection middleware chain because MercadoPago calls
 * a fixed URL without tenant headers/subdomains. Instead, the tenant is
 * extracted from the URL parameter and we manage our own DB connection.
 */
export const handleMercadoPagoWebhook = async (req: Request, res: Response, next: NextFunction) => {
  let client: any = null;
  try {
    // 1. Extract and validate tenant from URL
    const tenant = String(req.params.tenant || '').trim().toLowerCase();
    console.log(tenant);
    if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
      return res.status(400).send('Invalid tenant');
    }

    const body = req.body || {};
    const { id, type, data } = body;

    if (type !== 'payment' && !req.query['data.id']) {
      return res.status(200).send('Ignored');
    }

    const paymentId = String(data?.id ?? req.query['data.id'] ?? id ?? '');
    if (!paymentId) {
      return res.status(400).send('Missing payment ID');
    }

    // 2. Open DB connection and set tenant schema
    client = await pool.connect();
    await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

    // 3. Read tenant payment config
    const configResult = await client.query('SELECT * FROM "TenantPaymentConfig" LIMIT 1');
    const rawConfig = configResult.rows[0];

    if (!rawConfig || !rawConfig.is_active) {
      console.warn(`[Webhook] Tenant "${tenant}" has no active payment config — ignoring.`);
      return res.status(200).send('OK');
    }

    // Decrypt sensitive fields
    const tenantConfig = { ...rawConfig };
    for (const col of ENCRYPTED_COLUMNS) {
      if (tenantConfig[col]) {
        tenantConfig[col] = decrypt(tenantConfig[col]);
      }
    }

    // 4. Create a MercadoPago provider with tenant-specific credentials
    const paymentProvider = new MercadoPagoProvider({
      accessToken: tenantConfig.mp_access_token,
      frontendUrl: tenantConfig.frontend_url,
      backendUrl: tenantConfig.backend_url,
      tenant,
    });

    // 5. Verify webhook signature using tenant-specific secret
    if (tenantConfig.mp_webhook_secret && !paymentProvider.verifyWebhookSignature(req, tenantConfig.mp_webhook_secret)) {
      return res.status(400).send('Invalid signature');
    }

    // 6. Verify the payment with MercadoPago
    const paymentStatus = await fetchMpPaymentStatus(paymentId, paymentProvider);
    if (!paymentStatus) return res.status(200).send('OK');

    // 7. Validate that the external_reference tenant matches the URL tenant
    const parsed = parseTenantExternalReference(paymentStatus.external_reference);
    if (parsed && parsed.tenant !== tenant) {
      console.warn(`[Webhook] Tenant mismatch: URL="${tenant}", external_reference="${parsed.tenant}"`);
      return res.status(400).send('Tenant mismatch');
    }

    // 8. Resolve internal payment record and process status change
    const { PaymentRepositorySQL } = await import('../../repositories/payment/PaymentRepositorySQL');
    const { ReservationRepositorySQL } = await import('../../repositories/reservation/ReservationRepositorySQL');
    const { reservationServiceFactory } = await import('../../repositories/reservation/reservationServiceFactory');
    const { paymentServiceFactory } = await import('../../repositories/payment/paymentServiceFactory');

    const paymentRepo = new PaymentRepositorySQL(client);
    const reservationRepo = new ReservationRepositorySQL(client);
    const paymentService = paymentServiceFactory(paymentRepo, paymentProvider);
    const reservationService = reservationServiceFactory(reservationRepo);

    const paymentRecord = await resolveInternalPaymentRecord(paymentStatus, paymentRepo);
    if (paymentRecord === null || paymentRecord === false) return res.status(200).send('OK');

    await handlePaymentStatusChange(paymentStatus, paymentRecord, paymentService, reservationService);

    return res.status(200).send('OK');
  } catch (err) {
    console.error('Error handling MP Webhook:', err);
    next(err);
  } finally {
    if (client) {
      client.release();
    }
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

      const { reservationService } = res.locals.services as ServiceLocator;
      const allPayments = await paymentService.paymentRepo.getPaymentsByReservationId(payment.reservation_id);

      const reservation = await reservationService.getById(payment.reservation_id);
      if (reservation && reservation.status !== ReservationStatusEnum.ATTENDED) {
        const allArePaid = allPayments.every((p: any) => p.status === PaymentStatusEnum.PAID);

        if (allArePaid) {
          const totalPaid = allPayments.reduce((sum: number, p: any) => sum + Number(p.amount), 0);

          if (totalPaid !== Number(reservation.final_price)) {
            throw new Error('Calculos mal hechos, todos los paymets==PAID y totalPrice != totalPAID');
          }

          await reservationService.update(reservation.id, { status: ReservationStatusEnum.ATTENDED });
        }
      }

      return res.json(updated);
    }

    return res.status(400).json({ message: `Unsupported status transition: ${status}` });
  } catch (err) {
    next(err);
  }
};
