import { handlePaymentStatusChange } from '../../../presentation/controllers/paymentController';
import { PaymentStatusEnum, ReservationStatusEnum, PaymentMethodId, PaymentTypeEnum } from '../../../domain/models/models';
import { ProviderPaymentStatusEnum } from '../../../domain/payment/IPaymentProvider';

// Normalized status object as delivered by any payment provider.
const providerStatus = (status: ProviderPaymentStatusEnum) => ({
  status,
  rawStatus: status.toLowerCase(),
  externalReference: 'tenant:1',
  id: 'gw_123',
});

describe('Webhook payment status transitions', () => {
  let paymentServiceMock: any;
  let reservationServiceMock: any;

  beforeEach(() => {
    paymentServiceMock = {
      paymentRepo: {
        updatePaymentStatus: jest.fn(),
        createPayment: jest.fn(),
      },
    };

    reservationServiceMock = {
      getById: jest.fn(),
      update: jest.fn(),
      confirmIfPending: jest.fn(),
    };
  });

  it('updates payment to PAID and creates REMAINING payment if status is approved', async () => {
    const paymentRecord = {
      id: 1,
      reservation_id: 10,
      amount: 4000,
    };

    const reservation = {
      id: 10,
      status: ReservationStatusEnum.PENDING,
      final_price: 10000,
    };

    reservationServiceMock.getById.mockResolvedValue(reservation);
    // Atomic transition succeeds â€” this process wins the race
    reservationServiceMock.confirmIfPending.mockResolvedValue({
      ...reservation,
      status: ReservationStatusEnum.CONFIRMED,
    });

    await handlePaymentStatusChange(
      providerStatus(ProviderPaymentStatusEnum.APPROVED),
      paymentRecord,
      paymentServiceMock,
      reservationServiceMock
    );

    // 1. Payment status should be updated to PAID
    expect(paymentServiceMock.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(
      1,
      PaymentStatusEnum.PAID,
      expect.any(String) // new Date().toISOString()
    );

    // 2. Reservation should be confirmed atomically via confirmIfPending
    expect(reservationServiceMock.confirmIfPending).toHaveBeenCalledWith(10);

    // 3. A new payment for the remaining balance should be created
    expect(paymentServiceMock.paymentRepo.createPayment).toHaveBeenCalledWith({
      reservation_id: 10,
      amount: 6000, // 10000 - 4000
      paid_at: null,
      method_id: PaymentMethodId.CASH,
      status: PaymentStatusEnum.PENDING,
      external_reference: '',
      type: PaymentTypeEnum.REMAINING
    });
  });

  it('does NOT create REMAINING if another process already confirmed the reservation', async () => {
    const paymentRecord = {
      id: 1,
      reservation_id: 10,
      amount: 4000,
    };

    const reservation = {
      id: 10,
      status: ReservationStatusEnum.PENDING,
      final_price: 10000,
    };

    reservationServiceMock.getById.mockResolvedValue(reservation);
    // Atomic transition fails â€” another process already confirmed
    reservationServiceMock.confirmIfPending.mockResolvedValue(null);

    await handlePaymentStatusChange(
      providerStatus(ProviderPaymentStatusEnum.APPROVED),
      paymentRecord,
      paymentServiceMock,
      reservationServiceMock
    );

    // Payment is still marked PAID (idempotent)
    expect(paymentServiceMock.paymentRepo.updatePaymentStatus).toHaveBeenCalled();
    // confirmIfPending was attempted
    expect(reservationServiceMock.confirmIfPending).toHaveBeenCalledWith(10);
    // But NO remaining payment should be created
    expect(paymentServiceMock.paymentRepo.createPayment).not.toHaveBeenCalled();
  });

  it('only updates payment status if reservation is already CONFIRMED', async () => {
    const paymentRecord = {
      id: 1,
      reservation_id: 10,
      amount: 4000,
    };

    const reservation = {
      id: 10,
      status: ReservationStatusEnum.CONFIRMED, // Not PENDING
      final_price: 10000,
    };

    reservationServiceMock.getById.mockResolvedValue(reservation);

    await handlePaymentStatusChange(
      providerStatus(ProviderPaymentStatusEnum.APPROVED),
      paymentRecord,
      paymentServiceMock,
      reservationServiceMock
    );

    expect(paymentServiceMock.paymentRepo.updatePaymentStatus).toHaveBeenCalled();
    expect(reservationServiceMock.confirmIfPending).not.toHaveBeenCalled();
    expect(paymentServiceMock.paymentRepo.createPayment).not.toHaveBeenCalled();
  });

  it('updates payment to FAILED if status is rejected', async () => {
    const paymentRecord = { id: 1, reservation_id: 10 };

    await handlePaymentStatusChange(
      providerStatus(ProviderPaymentStatusEnum.REJECTED),
      paymentRecord,
      paymentServiceMock,
      reservationServiceMock
    );

    expect(paymentServiceMock.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(
      1,
      PaymentStatusEnum.FAILED
    );
    expect(reservationServiceMock.getById).not.toHaveBeenCalled();
  });

  it('updates payment to FAILED if status is cancelled', async () => {
    const paymentRecord = { id: 1, reservation_id: 10 };

    await handlePaymentStatusChange(
      providerStatus(ProviderPaymentStatusEnum.CANCELLED),
      paymentRecord,
      paymentServiceMock,
      reservationServiceMock
    );

    expect(paymentServiceMock.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(
      1,
      PaymentStatusEnum.FAILED
    );
    expect(reservationServiceMock.getById).not.toHaveBeenCalled();
  });
});
