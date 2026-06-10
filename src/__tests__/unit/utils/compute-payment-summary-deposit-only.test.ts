import { computePaymentSummary } from '../../../utils/paymentSummaryUtils';
import { PaymentStatusEnum, PaymentTypeEnum, Payment } from '../../../domain/models/models';

describe('Payment summary — deposit only scenario', () => {
  it('marks deposit as paid when a DEPOSIT payment has status PAID', () => {
    const payments: Payment[] = [
      {
        id: 1,
        reservation_id: 10,
        amount: 5000,
        paid_at: '2026-06-07T12:00:00Z',
        method_id: 2,
        status: PaymentStatusEnum.PAID,
        type: PaymentTypeEnum.DEPOSIT,
      },
    ];

    const summary = computePaymentSummary(payments, 10000);

    expect(summary.deposit_amount).toBe(5000);
    expect(summary.deposit_paid).toBe(true);
    expect(summary.remaining_amount).toBe(5000);
    expect(summary.remaining_paid).toBe(false);
    expect(summary.total_paid).toBe(5000);
  });

  it('marks deposit as NOT paid when DEPOSIT payment is still PENDING', () => {
    const payments: Payment[] = [
      {
        id: 1,
        reservation_id: 10,
        amount: 3000,
        paid_at: null,
        method_id: 2,
        status: PaymentStatusEnum.PENDING,
        type: PaymentTypeEnum.DEPOSIT,
      },
    ];

    const summary = computePaymentSummary(payments, 10000);

    expect(summary.deposit_amount).toBe(3000);
    expect(summary.deposit_paid).toBe(false);
    expect(summary.remaining_amount).toBe(7000);
    expect(summary.remaining_paid).toBe(false);
    expect(summary.total_paid).toBe(0);
  });

  it('returns zero summary when no payments exist', () => {
    const summary = computePaymentSummary([], 10000);

    expect(summary.deposit_amount).toBe(0);
    expect(summary.deposit_paid).toBe(false);
    expect(summary.remaining_amount).toBe(10000);
    expect(summary.remaining_paid).toBe(false);
    expect(summary.total_paid).toBe(0);
  });

  it('handles fully paid reservation (deposit + remaining both PAID)', () => {
    const payments: Payment[] = [
      {
        id: 1,
        reservation_id: 10,
        amount: 5000,
        paid_at: '2026-06-07T12:00:00Z',
        method_id: 2,
        status: PaymentStatusEnum.PAID,
        type: PaymentTypeEnum.DEPOSIT,
      },
      {
        id: 2,
        reservation_id: 10,
        amount: 5000,
        paid_at: '2026-06-07T14:00:00Z',
        method_id: 1,
        status: PaymentStatusEnum.PAID,
        type: PaymentTypeEnum.REMAINING,
      },
    ];

    const summary = computePaymentSummary(payments, 10000);

    expect(summary.deposit_amount).toBe(5000);
    expect(summary.deposit_paid).toBe(true);
    expect(summary.remaining_amount).toBe(5000);
    expect(summary.remaining_paid).toBe(true);
    expect(summary.total_paid).toBe(10000);
  });

  it('ignores FAILED and CANCELLED payments in total_paid', () => {
    const payments: Payment[] = [
      {
        id: 1,
        reservation_id: 10,
        amount: 5000,
        paid_at: null,
        method_id: 2,
        status: PaymentStatusEnum.FAILED,
        type: PaymentTypeEnum.DEPOSIT,
      },
      {
        id: 2,
        reservation_id: 10,
        amount: 5000,
        paid_at: null,
        method_id: 2,
        status: PaymentStatusEnum.CANCELLED,
        type: PaymentTypeEnum.DEPOSIT,
      },
    ];

    const summary = computePaymentSummary(payments, 10000);

    // deposit_amount comes from the first DEPOSIT payment found
    expect(summary.deposit_amount).toBe(5000);
    expect(summary.deposit_paid).toBe(false);
    expect(summary.total_paid).toBe(0);
  });
});
