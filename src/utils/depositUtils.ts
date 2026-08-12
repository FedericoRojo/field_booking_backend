/**
 * Pure deposit calculation utilities.
 * Extracted from reservationController.ts for testability and reuse.
 */

import { roundMoney } from './pricingUtils';
import { PaymentMethodId, PaymentStatusEnum, PaymentTypeEnum } from '../domain/models/models';

/**
 * Calculates the deposit amount based on the final price and tenant's deposit percentage.
 * Uses roundMoney to avoid floating point issues.
 */
export function calculateDepositAmount(finalPrice: number, depositPercentage: number): number {
  return roundMoney(finalPrice * (depositPercentage / 100));
}

/**
 * Calculates the remaining balance after the deposit.
 */
export function calculateRemainingBalance(finalPrice: number, depositAmount: number): number {
  return roundMoney(finalPrice - depositAmount);
}

/**
 * Creates a deposit payment record and returns the gateway's checkout URL.
 * Returns `undefined` when the reservation is free (finalPrice === 0).
 *
 * Flow:
 * 1. Creates a Payment record in PENDING status.
 * 2. Asks the gateway for a checkout → gets { checkoutUrl, checkoutId }.
 * 3. Transitions the payment to PROCESSING with the gateway's tracking fields.
 * 4. Returns the checkout URL for the frontend redirect.
 *
 * If step 2 fails (gateway API error), the payment stays in PENDING — the user can
 * retry later via the "Completar Pago" button in the dashboard, which calls retryPayment.
 */
export async function createDepositPayment(
  reservationId: number,
  finalPrice: number,
  payerEmail: string,
  paymentService: any,
  tenantBusinessConfigService: any,
): Promise<string | undefined> {
  if (finalPrice <= 0) return undefined;

  if (!paymentService.paymentProvider) {
    throw new Error('Online payments are not configured for this tenant');
  }

  const businessConfig = await tenantBusinessConfigService.getConfig();
  if (businessConfig?.deposit_percentage === undefined || businessConfig?.deposit_percentage === null) {
    throw new Error("Deposit Percentage no defined");
  }
  const depositPercentage = Number(businessConfig.deposit_percentage);
  const depositAmount = calculateDepositAmount(finalPrice, depositPercentage);

  const paymentRecord = await paymentService.paymentRepo.createPayment({
    reservation_id: reservationId,
    amount: depositAmount,
    paid_at: null,
    method_id: PaymentMethodId.ONLINE,
    status: PaymentStatusEnum.PENDING,
    external_reference: '',
    type: PaymentTypeEnum.DEPOSIT,
    provider: paymentService.paymentProvider.provider,
  });

  // Ask the gateway for a checkout
  const checkout = await paymentService.paymentProvider.createCheckout({
    items: [{
      title: `Deposit for reservation #${reservationId}`,
      unit_price: depositAmount,
      quantity: 1,
    }],
    externalReference: paymentRecord.id.toString(),
    payerEmail,
  });

  // Transition to PROCESSING — checkout was created successfully
  await paymentService.paymentRepo.updatePaymentToProcessing(
    paymentRecord.id,
    new Date().toISOString(),
    checkout.checkoutId,
    checkout.checkoutUrl,
  );

  return checkout.checkoutUrl;
}

