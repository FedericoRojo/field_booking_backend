import { handlePaymentStatusChange } from '../../../presentation/controllers/paymentController';
import { PaymentStatusEnum, ReservationStatusEnum, PaymentTypeEnum, PaymentMethodId } from '../../../domain/models/models';
import { ProviderPaymentStatusEnum } from '../../../domain/payment/IPaymentProvider';

// Builds the normalized status the webhook handler receives from the provider.
const providerStatus = (status: ProviderPaymentStatusEnum, id = 'gw_123') => ({
  status,
  rawStatus: status.toLowerCase(),
  externalReference: 'tenant:1',
  id,
});

describe('handlePaymentStatusChange (Webhook Transitions)', () => {
  let mockPaymentService: any;
  let mockReservationService: any;

  beforeEach(() => {
    mockPaymentService = {
      paymentRepo: {
        updatePaymentStatus: jest.fn(),
        createPayment: jest.fn(),
        updatePaymentToProcessing: jest.fn(),
      },
    };
    mockReservationService = {
      getById: jest.fn(),
      confirmIfPending: jest.fn(),
      update: jest.fn(),
      getBookedIntervalsByFieldAndRange: jest.fn(),
    };
    
    // Suppress console output for tests to keep logs clean
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('(PENDING, approved)', () => {
    it('should mark PAID, confirm reservation and create REMAINING payment if there is balance', async () => {
      const paymentRecord = { id: 1, reservation_id: 10, amount: 1000 };
      const reservation = { 
        id: 10, 
        status: ReservationStatusEnum.PENDING, 
        final_price: 3000 
      };
      
      mockReservationService.getById.mockResolvedValue(reservation);
      mockReservationService.confirmIfPending.mockResolvedValue(true);

      await handlePaymentStatusChange(providerStatus(ProviderPaymentStatusEnum.APPROVED), paymentRecord, mockPaymentService, mockReservationService);

      expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(
        1, PaymentStatusEnum.PAID, expect.any(String)
      );
      expect(mockReservationService.confirmIfPending).toHaveBeenCalledWith(10);
      expect(mockPaymentService.paymentRepo.createPayment).toHaveBeenCalledWith(expect.objectContaining({
        reservation_id: 10,
        amount: 2000,
        status: PaymentStatusEnum.PENDING,
        type: PaymentTypeEnum.REMAINING,
        method_id: PaymentMethodId.CASH,
      }));
    });
  });

  describe('(CANCELLED, approved, slot libre)', () => {
    it('should re-open reservation to CONFIRMED and create REMAINING payment', async () => {
      const paymentRecord = { id: 1, reservation_id: 10, amount: 1000 };
      const reservation = { 
        id: 10, 
        status: ReservationStatusEnum.CANCELLED, 
        final_price: 3000,
        field_id: 5,
        start_datetime: '2025-01-01T10:00:00Z',
        end_datetime: '2025-01-01T11:00:00Z'
      };

      mockReservationService.getById.mockResolvedValue(reservation);
      // Simular slot libre
      mockReservationService.getBookedIntervalsByFieldAndRange.mockResolvedValue([]);

      await handlePaymentStatusChange(providerStatus(ProviderPaymentStatusEnum.APPROVED), paymentRecord, mockPaymentService, mockReservationService);

      expect(mockReservationService.getBookedIntervalsByFieldAndRange).toHaveBeenCalledWith(5, reservation.start_datetime, reservation.end_datetime);
      expect(mockReservationService.update).toHaveBeenCalledWith(10, expect.objectContaining({
        status: ReservationStatusEnum.CONFIRMED,
        cancelled_at: null,
      }));
      expect(mockPaymentService.paymentRepo.createPayment).toHaveBeenCalledWith(expect.objectContaining({
        amount: 2000,
        type: PaymentTypeEnum.REMAINING
      }));
    });
  });

  describe('(CANCELLED, approved, slot ocupado)', () => {
    it('should NOT update reservation and should log a CRITICAL error', async () => {
      const paymentRecord = { id: 1, reservation_id: 10, amount: 1000 };
      const reservation = { 
        id: 10, 
        status: ReservationStatusEnum.CANCELLED, 
        final_price: 3000,
        field_id: 5,
        start_datetime: '2025-01-01T10:00:00Z',
        end_datetime: '2025-01-01T11:00:00Z'
      };

      mockReservationService.getById.mockResolvedValue(reservation);
      // Simular slot ocupado
      mockReservationService.getBookedIntervalsByFieldAndRange.mockResolvedValue([{ id: 99 }]);

      await handlePaymentStatusChange(providerStatus(ProviderPaymentStatusEnum.APPROVED, 'mp_123'), paymentRecord, mockPaymentService, mockReservationService);

      expect(mockReservationService.update).not.toHaveBeenCalled();
      expect(mockPaymentService.paymentRepo.createPayment).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('CRITICAL'));
    });
  });

  describe('(*, rejected)', () => {
    it('should mark payment FAILED and cancel PENDING reservation', async () => {
      const paymentRecord = { id: 1, reservation_id: 10 };
      const reservation = { id: 10, status: ReservationStatusEnum.PENDING };
      
      mockReservationService.getById.mockResolvedValue(reservation);

      await handlePaymentStatusChange(providerStatus(ProviderPaymentStatusEnum.REJECTED), paymentRecord, mockPaymentService, mockReservationService);

      expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(1, PaymentStatusEnum.FAILED);
      expect(mockReservationService.update).toHaveBeenCalledWith(10, expect.objectContaining({
        status: ReservationStatusEnum.CANCELLED,
        cancellation_reason: 'PAYMENT_REJECTED'
      }));
    });
  });

  describe('(*, cancelled)', () => {
    it('should mark payment CANCELLED and cancel PENDING reservation', async () => {
      const paymentRecord = { id: 1, reservation_id: 10 };
      const reservation = { id: 10, status: ReservationStatusEnum.PENDING };
      
      mockReservationService.getById.mockResolvedValue(reservation);

      await handlePaymentStatusChange(providerStatus(ProviderPaymentStatusEnum.CANCELLED), paymentRecord, mockPaymentService, mockReservationService);

      expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(1, PaymentStatusEnum.CANCELLED);
      expect(mockReservationService.update).toHaveBeenCalledWith(10, expect.objectContaining({
        status: ReservationStatusEnum.CANCELLED,
        cancellation_reason: 'PAYMENT_CANCELLED'
      }));
    });
  });

  describe('(*, pending/in_process)', () => {
    it('should maintain PROCESSING status and extend TTL without affecting reservation', async () => {
      const paymentRecord = { id: 1, provider_checkout_id: 'pref_1', provider_checkout_url: 'url' };

      await handlePaymentStatusChange(providerStatus(ProviderPaymentStatusEnum.IN_PROCESS), paymentRecord, mockPaymentService, mockReservationService);

      expect(mockPaymentService.paymentRepo.updatePaymentToProcessing).toHaveBeenCalledWith(
        1, expect.any(String), 'pref_1', 'url'
      );
      expect(mockReservationService.update).not.toHaveBeenCalled();
      expect(mockPaymentService.paymentRepo.updatePaymentStatus).not.toHaveBeenCalled();
    });
  });
});
