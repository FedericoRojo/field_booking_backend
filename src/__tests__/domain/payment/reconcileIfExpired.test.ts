import { reconcileIfExpired } from '../../../utils/reconciliation';
import { PaymentStatusEnum, ReservationStatusEnum, PaymentTypeEnum, PaymentMethodId } from '../../../domain/models/models';
import { ProviderPaymentStatusEnum } from '../../../domain/payment/IPaymentProvider';

// Builds the normalized status object a provider returns from
// findPaymentByExternalReference — what the gateway "said" about the payment.
const providerStatus = (status: ProviderPaymentStatusEnum, rawStatus = status.toLowerCase()) => ({
  status,
  rawStatus,
  externalReference: '1',
  id: 'gw-1',
});

describe('reconcileIfExpired', () => {
  let mockPaymentService: any;
  let mockReservationService: any;
  const originalDateNow = Date.now;

  beforeEach(() => {
    mockPaymentService = {
      paymentRepo: {
        updatePaymentStatus: jest.fn(),
        createPayment: jest.fn(),
        updatePaymentToProcessing: jest.fn(),
      },
      paymentProvider: {
        findPaymentByExternalReference: jest.fn(),
      }
    };
    mockReservationService = {
      getById: jest.fn(),
      confirmIfPending: jest.fn(),
      update: jest.fn(),
    };
    
    // Suppress console output for tests to keep logs clean
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    
    Date.now = jest.fn(() => new Date('2025-01-01T12:00:00Z').getTime());
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Date.now = originalDateNow;
  });

  it('should return no-op and NOT call MP if status is != PROCESSING', async () => {
    const payment = { id: 1, status: PaymentStatusEnum.PENDING };
    
    const result = await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(result).toBe(payment);
    expect(mockPaymentService.paymentProvider.findPaymentByExternalReference).not.toHaveBeenCalled();
  });

  it('should return no-op and NOT call MP if status is PROCESSING but TTL has not expired', async () => {
    // Current time is 12:00:00, started processing at 11:55:00 (5 mins ago, TTL is 20)
    const payment = { 
      id: 1, 
      status: PaymentStatusEnum.PROCESSING, 
      processing_started_at: '2025-01-01T11:55:00Z' 
    };

    const result = await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(result).toBe(payment);
    expect(mockPaymentService.paymentProvider.findPaymentByExternalReference).not.toHaveBeenCalled();
  });

  it('should call MP and mark PAID if TTL expired and MP says approved', async () => {
    // Current time is 12:00:00, started processing at 11:30:00 (30 mins ago)
    const payment = { 
      id: 1, 
      reservation_id: 10,
      status: PaymentStatusEnum.PROCESSING, 
      processing_started_at: '2025-01-01T11:30:00Z',
      amount: 1000
    };
    const reservation = { id: 10, status: ReservationStatusEnum.PENDING, final_price: 1500 };

    mockPaymentService.paymentProvider.findPaymentByExternalReference.mockResolvedValue(providerStatus(ProviderPaymentStatusEnum.APPROVED));
    mockReservationService.getById.mockResolvedValue(reservation);
    mockReservationService.confirmIfPending.mockResolvedValue(true);

    await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(mockPaymentService.paymentProvider.findPaymentByExternalReference).toHaveBeenCalledWith('1');
    expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(1, PaymentStatusEnum.PAID, expect.any(String));
    expect(mockReservationService.confirmIfPending).toHaveBeenCalledWith(10);
    expect(mockPaymentService.paymentRepo.createPayment).toHaveBeenCalled();
  });

  it('should call MP and mark FAILED if TTL expired and MP says rejected', async () => {
    const payment = { 
      id: 1, 
      reservation_id: 10,
      status: PaymentStatusEnum.PROCESSING, 
      processing_started_at: '2025-01-01T11:30:00Z' 
    };
    const reservation = { id: 10, status: ReservationStatusEnum.PENDING };

    mockPaymentService.paymentProvider.findPaymentByExternalReference.mockResolvedValue(providerStatus(ProviderPaymentStatusEnum.REJECTED));
    mockReservationService.getById.mockResolvedValue(reservation);

    await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(1, PaymentStatusEnum.CANCELLED);
    expect(mockReservationService.update).toHaveBeenCalledWith(10, expect.objectContaining({
      status: ReservationStatusEnum.CANCELLED,
      cancellation_reason: 'PROVIDER_REJECTED'
    }));
  });

  it('should call MP and extend TTL if TTL expired but MP says pending/in_process', async () => {
    const payment = {
      id: 1,
      status: PaymentStatusEnum.PROCESSING,
      processing_started_at: '2025-01-01T11:30:00Z',
      provider_checkout_id: 'pref_1',
      provider_checkout_url: 'url'
    };

    mockPaymentService.paymentProvider.findPaymentByExternalReference.mockResolvedValue(providerStatus(ProviderPaymentStatusEnum.PENDING));

    await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(mockPaymentService.paymentRepo.updatePaymentToProcessing).toHaveBeenCalledWith(
      1, expect.any(String), 'pref_1', 'url'
    );
    expect(mockPaymentService.paymentRepo.updatePaymentStatus).not.toHaveBeenCalled();
  });

  it('should call MP and mark CANCELLED if TTL expired and MP says cancelled', async () => {
    const payment = {
      id: 1,
      reservation_id: 10,
      status: PaymentStatusEnum.PROCESSING,
      processing_started_at: '2025-01-01T11:30:00Z'
    };
    const reservation = { id: 10, status: ReservationStatusEnum.PENDING };

    mockPaymentService.paymentProvider.findPaymentByExternalReference.mockResolvedValue(providerStatus(ProviderPaymentStatusEnum.CANCELLED));
    mockReservationService.getById.mockResolvedValue(reservation);

    await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(1, PaymentStatusEnum.CANCELLED);
    expect(mockReservationService.update).toHaveBeenCalledWith(10, expect.objectContaining({
      status: ReservationStatusEnum.CANCELLED,
      cancellation_reason: 'PROVIDER_CANCELLED'
    }));
  });

  it('should leave the payment unchanged (still PROCESSING) if the MP query itself throws', async () => {
    // A transient MP/network failure must NOT be treated as "payment doesn't exist" —
    // that would wrongly cancel a reservation whose payment may still succeed.
    const payment = {
      id: 1,
      reservation_id: 10,
      status: PaymentStatusEnum.PROCESSING,
      processing_started_at: '2025-01-01T11:30:00Z'
    };

    mockPaymentService.paymentProvider.findPaymentByExternalReference.mockRejectedValue(new Error('MP unreachable'));

    const result = await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(result).toBe(payment);
    expect(mockPaymentService.paymentRepo.updatePaymentStatus).not.toHaveBeenCalled();
    expect(mockReservationService.update).not.toHaveBeenCalled();
  });

  it('should cancel payment and reservation if TTL expired and MP returns 404 (null)', async () => {
    const payment = { 
      id: 1, 
      reservation_id: 10,
      status: PaymentStatusEnum.PROCESSING, 
      processing_started_at: '2025-01-01T11:30:00Z' 
    };
    const reservation = { id: 10, status: ReservationStatusEnum.PENDING };

    mockPaymentService.paymentProvider.findPaymentByExternalReference.mockResolvedValue(null);
    mockReservationService.getById.mockResolvedValue(reservation);

    await reconcileIfExpired(payment as any, mockPaymentService, mockReservationService);

    expect(mockPaymentService.paymentRepo.updatePaymentStatus).toHaveBeenCalledWith(1, PaymentStatusEnum.CANCELLED);
    expect(mockReservationService.update).toHaveBeenCalledWith(10, expect.objectContaining({
      status: ReservationStatusEnum.CANCELLED,
      cancellation_reason: 'PROCESSING_TTL_EXPIRED_NO_PROVIDER_PAYMENT'
    }));
  });
});
