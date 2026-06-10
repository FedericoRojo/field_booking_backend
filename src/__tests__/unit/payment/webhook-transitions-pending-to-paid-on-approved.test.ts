import { handlePaymentStatusChange } from '../../../presentation/controllers/paymentController';
import { PaymentStatusEnum, ReservationStatusEnum, PaymentMethodId, PaymentTypeEnum } from '../../../domain/models/models';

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

    await handlePaymentStatusChange(
      { status: 'approved' },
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

    // 2. Reservation status should be updated to CONFIRMED
    expect(reservationServiceMock.update).toHaveBeenCalledWith(10, {
      status: ReservationStatusEnum.CONFIRMED,
    });

    // 3. A new payment for the remaining balance should be created
    expect(paymentServiceMock.paymentRepo.createPayment).toHaveBeenCalledWith({
      reservation_id: 10,
      amount: 6000, // 10000 - 4000
      paid_at: null,
      method_id: PaymentMethodId.CASH,
      status: PaymentStatusEnum.PENDING,
      external_reference: '',
      type: PaymentTypeEnum.DEPOSIT // Note: the controller currently uses DEPOSIT here, which might be a bug, but we test the current behavior.
    });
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
      { status: 'approved' },
      paymentRecord,
      paymentServiceMock,
      reservationServiceMock
    );

    expect(paymentServiceMock.paymentRepo.updatePaymentStatus).toHaveBeenCalled();
    expect(reservationServiceMock.update).not.toHaveBeenCalled();
    expect(paymentServiceMock.paymentRepo.createPayment).not.toHaveBeenCalled();
  });

  it('updates payment to FAILED if status is rejected', async () => {
    const paymentRecord = { id: 1, reservation_id: 10 };

    await handlePaymentStatusChange(
      { status: 'rejected' },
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
      { status: 'cancelled' },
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
