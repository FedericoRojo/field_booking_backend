/**
 * Lazy reconciliation for PROCESSING payments whose TTL has expired.
 *
 * When a payment is in PROCESSING state and its TTL has expired (20 minutes),
 * this module queries the payment gateway to determine the real payment status
 * and synchronizes the local state accordingly.
 *
 * This replaces the need for a background cron job — reconciliation happens
 * on-demand when the user queries their reservation/payment status.
 *
 * See docs/payment-state-machine.md for the full state machine.
 */

import { Payment, PaymentStatusEnum, ReservationStatusEnum, PaymentMethodId, PaymentTypeEnum } from '../domain/models/models';
import { ProviderPaymentStatus, ProviderPaymentStatusEnum } from '../domain/payment/IPaymentProvider';
import { PaymentService } from '../repositories/payment/paymentServiceFactory';

/**
 * TTL for PROCESSING state: 20 minutes. Shared with retryPayment
 * (reservationController) so both agree on when a checkout is stale.
 */
export const PROCESSING_TTL_MS = 20 * 60 * 1000;

/**
 * Checks if a PROCESSING payment's TTL has expired.
 */
function isProcessingExpired(payment: Payment): boolean {
  if (!payment.processing_started_at) return true;
  return Date.now() - new Date(payment.processing_started_at).getTime() > PROCESSING_TTL_MS;
}

/**
 * Cancels a payment and its associated reservation.
 * Used when a PROCESSING payment expires without a real payment in MercadoPago.
 */
async function cancelPaymentAndReservation(
  payment: Payment,
  paymentService: PaymentService,
  reservationService: any,
  reason: string,
): Promise<Payment> {
  const updatedPayment = await paymentService.paymentRepo.updatePaymentStatus(
    payment.id,
    PaymentStatusEnum.CANCELLED,
  );

  const reservation = await reservationService.getById(payment.reservation_id);
  if (reservation && reservation.status === ReservationStatusEnum.PENDING) {
    await reservationService.update(reservation.id, {
      status: ReservationStatusEnum.CANCELLED,
      cancelled_at: new Date().toISOString(),
      cancelled_by_user_id: null,
      cancellation_reason: reason,
    });
    console.log(`[Reconciliation] Cancelled reservation ${reservation.id} — ${reason}`);
  }

  return updatedPayment || payment;
}

/**
 * Marks payment as PAID and confirms the associated pending reservation.
 * It also generates the REMAINING payment if applicable.
 */
async function handleApprovedPayment(
  payment: Payment,
  paymentService: PaymentService,
  reservationService: any,
): Promise<Payment> {
  const updated = await paymentService.paymentRepo.updatePaymentStatus(
    payment.id,
    PaymentStatusEnum.PAID,
    new Date().toISOString(),
  );

  const reservation = await reservationService.getById(payment.reservation_id);
  if (reservation && reservation.status === ReservationStatusEnum.PENDING) {
    // Atomic transition: only succeeds if the reservation is still PENDING.
    // Prevents duplicate REMAINING payments when webhook and reconciliation race.
    const confirmed = await reservationService.confirmIfPending(reservation.id);

    if (confirmed) {
      console.log(`[Reconciliation] Payment ${payment.id} → PAID, reservation ${reservation.id} → CONFIRMED`);

      const remainingBalance = Number(reservation.final_price) - Number(payment.amount);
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
        console.log(`[Reconciliation] Created REMAINING payment for reservation ${reservation.id} (Amount: ${remainingBalance})`);
      }
    }
  }

  return updated || payment;
}

/**
 * Extends the processing TTL for a payment that is still pending or in process at the gateway.
 */
async function handlePendingPayment(
  payment: Payment,
  paymentService: PaymentService,
  providerStatus: string,
): Promise<Payment> {
  console.log(`[Reconciliation] Payment ${payment.id} still ${providerStatus} at the gateway. Extending TTL.`);
  const updated = await paymentService.paymentRepo.updatePaymentToProcessing(
    payment.id,
    new Date().toISOString(),
    payment.provider_checkout_id || '',
    payment.provider_checkout_url || '',
  );
  return updated || payment;
}

/**
 * Synchronizes the local payment and reservation status based on the gateway's payment status.
 */
async function synchronizeWithProviderStatus(
  payment: Payment,
  providerPayment: ProviderPaymentStatus,
  paymentService: PaymentService,
  reservationService: any,
): Promise<Payment> {
  console.log(`[Reconciliation] Found gateway payment for ${payment.id}: status="${providerPayment.rawStatus}"`);

  switch (providerPayment.status) {
    case ProviderPaymentStatusEnum.APPROVED:
      return handleApprovedPayment(payment, paymentService, reservationService);

    case ProviderPaymentStatusEnum.REJECTED:
      console.log(`[Reconciliation] Payment ${payment.id} → CANCELLED (gateway rejected)`);
      return cancelPaymentAndReservation(payment, paymentService, reservationService, 'PROVIDER_REJECTED');

    case ProviderPaymentStatusEnum.CANCELLED:
      console.log(`[Reconciliation] Payment ${payment.id} → CANCELLED (gateway cancelled)`);
      return cancelPaymentAndReservation(payment, paymentService, reservationService, 'PROVIDER_CANCELLED');

    case ProviderPaymentStatusEnum.PENDING:
    case ProviderPaymentStatusEnum.IN_PROCESS:
      return handlePendingPayment(payment, paymentService, providerPayment.rawStatus);

    default:
      console.warn(`[Reconciliation] Unhandled gateway status "${providerPayment.rawStatus}" for payment ${payment.id}. Cancelling.`);
      return cancelPaymentAndReservation(
        payment,
        paymentService,
        reservationService,
        `UNKNOWN_PROVIDER_STATUS_${providerPayment.rawStatus}`,
      );
  }
}

/**
 * If a payment is in PROCESSING with an expired TTL, queries the payment gateway
 * to determine the real status and synchronizes accordingly.
 *
 * - No payment at the gateway → cancel payment + reservation (user abandoned checkout)
 * - APPROVED → mark PAID + confirm reservation
 * - REJECTED / CANCELLED → mark CANCELLED + cancel reservation
 * - PENDING / IN_PROCESS → extend processing_started_at (real offline payment pending)
 *
 * Returns the (possibly updated) payment.
 */
export async function reconcileIfExpired(
  payment: Payment,
  paymentService: PaymentService,
  reservationService: any,
): Promise<Payment> {
  if (payment.status !== PaymentStatusEnum.PROCESSING) {
    return payment;
  }

  if (!isProcessingExpired(payment)) {
    return payment;
  }

  if (!paymentService.paymentProvider) {
    console.warn(`[Reconciliation] No payment provider configured. Cancelling payment ${payment.id}.`);
    return cancelPaymentAndReservation(payment, paymentService, reservationService, 'PROCESSING_TTL_EXPIRED_NO_PROVIDER');
  }

  try {
    const providerPayment = await paymentService.paymentProvider.findPaymentByExternalReference(
      payment.id.toString(),
    );

    if (!providerPayment) {
      console.log(`[Reconciliation] No gateway payment found for payment ${payment.id}. Cancelling.`);
      return cancelPaymentAndReservation(payment, paymentService, reservationService, 'PROCESSING_TTL_EXPIRED_NO_PROVIDER_PAYMENT');
    }

    return await synchronizeWithProviderStatus(payment, providerPayment, paymentService, reservationService);
  } catch (error) {
    // If we can't reach the gateway, don't cancel — leave as PROCESSING for next attempt
    console.error(`[Reconciliation] Error querying the gateway for payment ${payment.id}:`, error);
    return payment;
  }
}

/**
 * Reconciles all PROCESSING payments in a list of payments.
 * Useful for batch reconciliation when listing reservations.
 */
export async function reconcilePaymentsList(
  payments: Payment[],
  paymentService: PaymentService,
  reservationService: any,
): Promise<Payment[]> {
  const results: Payment[] = [];
  for (const payment of payments) {
    results.push(await reconcileIfExpired(payment, paymentService, reservationService));
  }
  return results;
}
