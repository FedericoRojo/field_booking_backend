import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentMethodId, PaymentProviderEnum, PaymentStatusEnum, ReservationStatusEnum, PaymentTypeEnum } from '../../domain/models/models';
import {
  IPaymentProvider,
  ProviderPaymentStatus,
  ProviderPaymentStatusEnum,
  ProviderWebhookRequest,
} from '../../domain/payment/IPaymentProvider';
import { pool } from '../../infrastructure/db';
import { createPaymentProvider, isSupportedPaymentProvider } from '../../infrastructure/payment/paymentProviderRegistry';
import { decryptPaymentConfigRow } from '../../repositories/tenantPaymentProviderConfig/paymentConfigEncryption';
import { ensureFreshAccessToken } from '../../utils/providerTokenRefresh';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/** Reduces an Express request to the plain shape providers understand. */
function toProviderWebhookRequest(req: Request): ProviderWebhookRequest {
  return {
    headers: req.headers as Record<string, string | string[] | undefined>,
    query: req.query as Record<string, unknown>,
    body: req.body,
  };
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

async function fetchProviderPaymentStatus(
  providerPaymentId: string,
  paymentProvider: IPaymentProvider,
): Promise<ProviderPaymentStatus | null> {
  try {
    return await paymentProvider.verifyPayment(providerPaymentId);
  } catch (providerError: any) {
    if (paymentProvider.isPaymentNotFoundError(providerError)) {
      console.warn(`[Webhook] Gateway payment ID "${providerPaymentId}" not found — ignoring.`);
      return null;
    }
    // Wrap plain gateway error objects so they log correctly
    throw new Error(typeof providerError === 'object' ? JSON.stringify(providerError) : String(providerError));
  }
}

export async function resolveInternalPaymentRecord(
  paymentStatus: { externalReference: string; status?: ProviderPaymentStatusEnum },
  paymentRepo: any,
): Promise<any | null | false> {
  const parsed = parseTenantExternalReference(paymentStatus.externalReference);
  const internalPaymentId = parsed?.paymentId ?? Number(paymentStatus.externalReference);

  if (!internalPaymentId || Number.isNaN(internalPaymentId)) {
    console.warn(`[Webhook] Unknown external reference: "${paymentStatus.externalReference}"`);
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

  // Terminal states (FAILED, CANCELLED, REFUNDED): ignore unless webhook says 'approved'
  // (race condition: webhook approved arrives after lazy reconciliation cancelled the payment)
  const terminalStates = [PaymentStatusEnum.FAILED, PaymentStatusEnum.CANCELLED, PaymentStatusEnum.REFUNDED];
  if (terminalStates.includes(paymentRecord.status)) {
    if (paymentStatus.status === ProviderPaymentStatusEnum.APPROVED) {
      // Webhook has priority — allow processing to re-open or handle the late approval
      console.warn(`[Webhook] Payment ${internalPaymentId} is ${paymentRecord.status} but the gateway says approved — processing late approval.`);
      return paymentRecord;
    }
    console.log(`[Webhook] Payment ${internalPaymentId} already in terminal state ${paymentRecord.status} — ignoring.`);
    return false;
  }

  return paymentRecord;
}



async function handleApprovedPayment(
  paymentStatus: any,
  paymentRecord: any,
  paymentService: any,
  reservationService: any,
): Promise<void> {
  await paymentService.paymentRepo.updatePaymentStatus(
    paymentRecord.id,
    PaymentStatusEnum.PAID,
    new Date().toISOString(),
  );

  const reservation = await reservationService.getById(paymentRecord.reservation_id);

  if (reservation && reservation.status === ReservationStatusEnum.PENDING) {
    // Atomic transition: only succeeds if the reservation is still PENDING.
    // Prevents duplicate REMAINING payments when webhook and reconciliation race.
    const confirmed = await reservationService.confirmIfPending(reservation.id);

    if (confirmed) {
      const remainingBalance = Number(reservation.final_price) - Number(paymentRecord.amount);
      if (remainingBalance > 0) {
        await paymentService.paymentRepo.createPayment({
          reservation_id: reservation.id,
          amount: remainingBalance,
          paid_at: null,
          method_id: PaymentMethodId.CASH,
          status: PaymentStatusEnum.PENDING,
          external_reference: '',
          type: PaymentTypeEnum.REMAINING
        });
      }
    }
  } else if (reservation && reservation.status === ReservationStatusEnum.CANCELLED) {
    // Race condition: lazy reconciliation cancelled the reservation before
    // the webhook arrived. Check if the slot is still free.
    const conflicting = await reservationService.getBookedIntervalsByFieldAndRange(
      reservation.field_id,
      reservation.start_datetime,
      reservation.end_datetime,
    );

    if (!conflicting || conflicting.length === 0) {
      // Slot appears free — attempt to re-open the reservation.
      // The DB exclusion constraint (excl_reservation_no_overlap) acts as a safety net:
      // if a concurrent createReservation() committed between our SELECT and this UPDATE,
      // the constraint will reject our UPDATE and we'll fall into the catch.
      try {
        await reservationService.update(reservation.id, {
          status: ReservationStatusEnum.CONFIRMED,
          cancelled_at: null,
          cancelled_by_user_id: null,
          cancellation_reason: null,
        });

        const remainingBalance = Number(reservation.final_price) - Number(paymentRecord.amount);
        if (remainingBalance > 0) {
          await paymentService.paymentRepo.createPayment({
            reservation_id: reservation.id,
            amount: remainingBalance,
            paid_at: null,
            method_id: PaymentMethodId.CASH,
            status: PaymentStatusEnum.PENDING,
            external_reference: '',
            type: PaymentTypeEnum.REMAINING
          });
        }
        console.log(`[Webhook] Re-opened cancelled reservation ${reservation.id} — slot was still free.`);
      } catch (constraintErr: any) {
        // Exclusion constraint violation — another reservation was committed concurrently
        console.error(
          `[Webhook] CRITICAL: Payment ${paymentRecord.id} approved but could not re-open reservation ${reservation.id} ` +
          `— slot overlap detected (constraint violation). Manual refund required. ` +
          `Gateway payment ID: ${paymentStatus.id}. Error: ${constraintErr.message}`
        );
      }
    } else {
      // Slot was taken by another user — payment is PAID but no slot available
      // Log as ERROR for manual admin resolution (refund needed)
      console.error(
        `[Webhook] CRITICAL: Payment ${paymentRecord.id} approved but reservation ${reservation.id} ` +
        `was already cancelled and slot is taken. Manual refund required. ` +
        `Gateway payment ID: ${paymentStatus.id}`
      );
    }
  }
}

async function handleRejectedPayment(
  paymentRecord: any,
  paymentService: any,
  reservationService: any,
): Promise<void> {
  await paymentService.paymentRepo.updatePaymentStatus(paymentRecord.id, PaymentStatusEnum.FAILED);

  // Cancel the associated reservation
  const reservation = await reservationService.getById(paymentRecord.reservation_id);
  if (reservation && reservation.status === ReservationStatusEnum.PENDING) {
    await reservationService.update(reservation.id, {
      status: ReservationStatusEnum.CANCELLED,
      cancelled_at: new Date().toISOString(),
      cancelled_by_user_id: null,
      cancellation_reason: 'PAYMENT_REJECTED',
    });
    console.log(`[Webhook] Cancelled reservation ${reservation.id} — payment rejected.`);
  }
}

async function handleCancelledPayment(
  paymentRecord: any,
  paymentService: any,
  reservationService: any,
): Promise<void> {
  await paymentService.paymentRepo.updatePaymentStatus(paymentRecord.id, PaymentStatusEnum.CANCELLED);

  // Cancel the associated reservation
  const reservation = await reservationService.getById(paymentRecord.reservation_id);
  if (reservation && reservation.status === ReservationStatusEnum.PENDING) {
    await reservationService.update(reservation.id, {
      status: ReservationStatusEnum.CANCELLED,
      cancelled_at: new Date().toISOString(),
      cancelled_by_user_id: null,
      cancellation_reason: 'PAYMENT_CANCELLED',
    });
    console.log(`[Webhook] Cancelled reservation ${reservation.id} — payment cancelled.`);
  }
}

async function handleProcessingPayment(
  paymentStatus: any,
  paymentRecord: any,
  paymentService: any,
): Promise<void> {
  // Payment is still processing in MP — update processing_started_at to maintain state or extend TTL
  await paymentService.paymentRepo.updatePaymentToProcessing(
    paymentRecord.id,
    new Date().toISOString(),
    paymentRecord.provider_checkout_id || '',
    paymentRecord.provider_checkout_url || '',
  );
  console.log(`[Webhook] Payment ${paymentRecord.id} status '${paymentStatus.rawStatus}' — maintaining PROCESSING.`);
}


function handleUnhandledPaymentStatus(
  paymentStatus: any,
  paymentRecord: any,
): void {
  // Status we don't model — log explicitly instead of ignoring silently
  console.warn(
    `[Webhook] Unhandled gateway status "${paymentStatus.rawStatus}" for payment ${paymentRecord.id}. ` +
    `Gateway payment ID: ${paymentStatus.id}. No action taken.`
  );
}

/**
 * Applies the appropriate domain state changes based on the gateway's payment status.
 *
 * Key behaviors:
 * - APPROVED: marks payment PAID, confirms reservation. Handles race condition
 *   where lazy reconciliation already cancelled the reservation.
 * - REJECTED/CANCELLED: marks payment FAILED/CANCELLED and cancels the reservation.
 * - PENDING/IN_PROCESS: maintains/moves payment to PROCESSING.
 * - Anything else: logged explicitly instead of silently ignored.
 *
 * See docs/payment-state-machine.md for the full table.
 */
export async function handlePaymentStatusChange(
  paymentStatus: ProviderPaymentStatus,
  paymentRecord: any,
  paymentService: any,
  reservationService: any,
): Promise<void> {
  switch (paymentStatus.status) {
    case ProviderPaymentStatusEnum.APPROVED:
      await handleApprovedPayment(paymentStatus, paymentRecord, paymentService, reservationService);
      break;
    case ProviderPaymentStatusEnum.REJECTED:
      await handleRejectedPayment(paymentRecord, paymentService, reservationService);
      break;
    case ProviderPaymentStatusEnum.CANCELLED:
      await handleCancelledPayment(paymentRecord, paymentService, reservationService);
      break;
    case ProviderPaymentStatusEnum.PENDING:
    case ProviderPaymentStatusEnum.IN_PROCESS:
      await handleProcessingPayment(paymentStatus, paymentRecord, paymentService);
      break;
    default:
      handleUnhandledPaymentStatus(paymentStatus, paymentRecord);
  }
}

/**
 * POST /payment/webhook/:provider/:tenant
 * POST /payment/webhook/:tenant            (legacy alias, assumes MercadoPago)
 *
 * Payment gateway webhook handler. This endpoint does NOT go through the normal
 * resolveTenant + openDbConnection middleware chain because gateways call a
 * fixed URL without tenant headers/subdomains. Instead, the tenant is extracted
 * from the URL parameter and we manage our own DB connection.
 *
 * Signature verification and notification parsing are delegated to the provider,
 * so this handler stays gateway-agnostic.
 */
export const handlePaymentWebhook = async (req: Request, res: Response, next: NextFunction) => {
  let client: any = null;
  try {
    // 1. Extract and validate tenant and gateway from the URL. The legacy route
    // carries no :provider — those notifications belong to MercadoPago, the only
    // gateway that existed when that URL was handed out.
    const tenant = String(req.params.tenant || '').trim().toLowerCase();

    if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
      return res.status(400).send('Invalid tenant');
    }

    const providerParam = String(req.params.provider || PaymentProviderEnum.MERCADO_PAGO).trim().toLowerCase();
    if (!isSupportedPaymentProvider(providerParam)) {
      console.warn(`[Webhook] Unknown payment provider "${providerParam}" in URL — ignoring.`);
      return res.status(400).send('Invalid provider');
    }

    // 2. Open DB connection and set tenant schema
    client = await pool.connect();
    await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

    // 3. Read the tenant's config for this gateway
    const configResult = await client.query(
      'SELECT * FROM "TenantPaymentProviderConfig" WHERE provider = $1 LIMIT 1',
      [providerParam],
    );
    let rawConfig = configResult.rows[0];

    if (!rawConfig || !rawConfig.is_active) {
      console.warn(`[Webhook] Tenant "${tenant}" has no active "${providerParam}" config — ignoring.`);
      return res.status(200).send('OK');
    }

    // Lazily refresh the OAuth token if it's about to expire (no-op for
    // legacy static tokens — token_expires_at NULL), then decrypt.
    rawConfig = await ensureFreshAccessToken(client, rawConfig);
    const tenantConfig = decryptPaymentConfigRow(rawConfig);

    // 4. Build the gateway client with tenant-specific credentials
    const paymentProvider = createPaymentProvider(tenantConfig, tenant);
    if (!paymentProvider) {
      console.warn(`[Webhook] Could not build "${providerParam}" provider for tenant "${tenant}" — ignoring.`);
      return res.status(200).send('OK');
    }

    const webhookRequest = toProviderWebhookRequest(req);

    // 5. Verify webhook signature using tenant-specific secret
    if (tenantConfig.webhook_secret && !paymentProvider.verifyWebhookSignature(webhookRequest, tenantConfig.webhook_secret)) {
      return res.status(400).send('Invalid signature');
    }

    // 6. Let the gateway tell us what this notification is about
    const parsedWebhook = paymentProvider.parseWebhookNotification(webhookRequest);
    if (parsedWebhook.action === 'ignore') {
      return res.status(200).send('Ignored');
    }
    if (parsedWebhook.action === 'invalid') {
      return res.status(400).send(parsedWebhook.reason);
    }

    // 7. Verify the payment with the gateway
    const paymentStatus = await fetchProviderPaymentStatus(parsedWebhook.providerPaymentId, paymentProvider);
    if (!paymentStatus) return res.status(200).send('OK');

    // 8. Validate that the external reference's tenant matches the URL tenant
    const parsed = parseTenantExternalReference(paymentStatus.externalReference);
    if (parsed && parsed.tenant !== tenant) {
      console.warn(`[Webhook] Tenant mismatch: URL="${tenant}", external reference="${parsed.tenant}"`);
      return res.status(400).send('Tenant mismatch');
    }

    // 9. Resolve internal payment record and process status change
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
    console.error('Error handling payment webhook:', err);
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

    const { paymentService, reservationService } = res.locals.services as ServiceLocator;
    const payments = await (paymentService as any).paymentRepo.getPaymentsByReservationId(reservationId);

    // Lazy reconciliation: reconcile any PROCESSING payments with expired TTL
    const reconciledPayments: any[] = [];
    for (const p of payments as any[]) {
      const { reconcileIfExpired: reconcile } = await import('../../utils/reconciliation');
      reconciledPayments.push(await reconcile(p, paymentService, reservationService));
    }

    return res.json(reconciledPayments);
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
