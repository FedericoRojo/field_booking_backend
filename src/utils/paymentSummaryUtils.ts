import { Payment, PaymentSummary, PaymentStatusEnum, PaymentTypeEnum } from '../domain/models/models';

/**
 * Calcula el resumen de pagos de una reserva a partir de sus payments y el precio final.
 * Función pura: no tiene side effects ni accede a la base de datos.
 */
export function computePaymentSummary(
  payments: Payment[],
  finalPrice: number,
): PaymentSummary {
  const depositPayment = payments.find((p) => p.type === PaymentTypeEnum.DEPOSIT);
  const depositAmount = depositPayment ? Number(depositPayment.amount) : 0;

  const depositPaid = payments.some(
    (p) => p.type === PaymentTypeEnum.DEPOSIT && p.status === PaymentStatusEnum.PAID,
  );
  const remainingPaid = payments.some(
    (p) => p.type === PaymentTypeEnum.REMAINING && p.status === PaymentStatusEnum.PAID,
  );
  const totalPaid = payments
    .filter((p) => p.status === PaymentStatusEnum.PAID)
    .reduce((sum, p) => sum + Number(p.amount), 0);

  return {
    deposit_amount: depositAmount,
    deposit_paid: depositPaid,
    remaining_amount: Math.max(0, Number(finalPrice) - depositAmount),
    remaining_paid: remainingPaid,
    total_paid: totalPaid,
  };
}
