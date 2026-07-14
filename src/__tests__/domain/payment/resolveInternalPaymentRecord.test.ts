import { resolveInternalPaymentRecord } from '../../../presentation/controllers/paymentController';
import { PaymentStatusEnum } from '../../../domain/models/models';

describe('resolveInternalPaymentRecord', () => {
  let mockPaymentRepo: any;

  beforeEach(() => {
    mockPaymentRepo = {
      getPaymentById: jest.fn(),
    };
    // Suppress console output for tests to keep logs clean
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should return null if external_reference is invalid', async () => {
    const result = await resolveInternalPaymentRecord({ external_reference: 'invalid' }, mockPaymentRepo);
    expect(result).toBeNull();
  });

  it('should return null if payment record is not found in DB', async () => {
    mockPaymentRepo.getPaymentById.mockResolvedValue(null);
    const result = await resolveInternalPaymentRecord({ external_reference: 'tenant:123' }, mockPaymentRepo);
    expect(result).toBeNull();
  });

  it('should return the payment if status is PENDING', async () => {
    const payment = { id: 123, status: PaymentStatusEnum.PENDING };
    mockPaymentRepo.getPaymentById.mockResolvedValue(payment);
    const result = await resolveInternalPaymentRecord({ external_reference: '123' }, mockPaymentRepo);
    expect(result).toEqual(payment);
  });

  it('should return the payment if status is PROCESSING', async () => {
    const payment = { id: 123, status: PaymentStatusEnum.PROCESSING };
    mockPaymentRepo.getPaymentById.mockResolvedValue(payment);
    const result = await resolveInternalPaymentRecord({ external_reference: 'tenant:123' }, mockPaymentRepo);
    expect(result).toEqual(payment);
  });

  it('should return false if payment status is already PAID', async () => {
    const payment = { id: 123, status: PaymentStatusEnum.PAID };
    mockPaymentRepo.getPaymentById.mockResolvedValue(payment);
    const result = await resolveInternalPaymentRecord({ external_reference: '123' }, mockPaymentRepo);
    expect(result).toBe(false);
  });

  it('should return payment if status is terminal (CANCELLED) and webhook status is approved', async () => {
    const payment = { id: 123, status: PaymentStatusEnum.CANCELLED };
    mockPaymentRepo.getPaymentById.mockResolvedValue(payment);
    const result = await resolveInternalPaymentRecord({ external_reference: '123', status: 'approved' }, mockPaymentRepo);
    expect(result).toEqual(payment);
  });

  it('should return false if status is terminal (FAILED) and webhook status is rejected', async () => {
    const payment = { id: 123, status: PaymentStatusEnum.FAILED };
    mockPaymentRepo.getPaymentById.mockResolvedValue(payment);
    const result = await resolveInternalPaymentRecord({ external_reference: '123', status: 'rejected' }, mockPaymentRepo);
    expect(result).toBe(false);
  });

  it('should return false if status is terminal (REFUNDED) and webhook status is pending', async () => {
    const payment = { id: 123, status: PaymentStatusEnum.REFUNDED };
    mockPaymentRepo.getPaymentById.mockResolvedValue(payment);
    const result = await resolveInternalPaymentRecord({ external_reference: '123', status: 'pending' }, mockPaymentRepo);
    expect(result).toBe(false);
  });
});
