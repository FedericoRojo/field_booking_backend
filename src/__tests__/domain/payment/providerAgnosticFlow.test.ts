/**
 * Proves the payment flow is gateway-agnostic: a fake in-memory provider —
 * implementing nothing but IPaymentProvider — drives the full state machine
 * (checkout → webhook approved → reservation CONFIRMED → REMAINING payment)
 * without MercadoPago appearing anywhere. This is the guarantee that adding a
 * new gateway (e.g. Modo) needs no changes outside infrastructure/payment/.
 */
import { handlePaymentStatusChange, resolveInternalPaymentRecord } from '../../../presentation/controllers/paymentController';
import { reconcileIfExpired } from '../../../utils/reconciliation';
import { createDepositPayment } from '../../../utils/depositUtils';
import {
  PaymentMethodId,
  PaymentProviderEnum,
  PaymentStatusEnum,
  PaymentTypeEnum,
  ReservationStatusEnum,
} from '../../../domain/models/models';
import {
  CheckoutRequest,
  CheckoutResult,
  IPaymentProvider,
  ParsedWebhook,
  ProviderPaymentStatus,
  ProviderPaymentStatusEnum,
  ProviderWebhookRequest,
} from '../../../domain/payment/IPaymentProvider';

/** A gateway that exists only in memory. */
class FakeProvider implements IPaymentProvider {
  // Any registered enum value works; the flow never branches on which one it is.
  readonly provider = PaymentProviderEnum.MERCADO_PAGO;

  checkouts: CheckoutRequest[] = [];
  /** What the fake gateway will answer when asked about a payment. */
  paymentsByExternalReference = new Map<string, ProviderPaymentStatusEnum>();

  async createCheckout(data: CheckoutRequest): Promise<CheckoutResult> {
    this.checkouts.push(data);
    return {
      checkoutId: `fake-checkout-${this.checkouts.length}`,
      checkoutUrl: `https://fake.gateway/pay/${data.externalReference}`,
    };
  }

  async verifyPayment(providerPaymentId: string): Promise<ProviderPaymentStatus> {
    const externalReference = providerPaymentId.replace('fake-payment-', '');
    return this.statusFor(externalReference, providerPaymentId);
  }

  async findPaymentByExternalReference(externalReference: string): Promise<ProviderPaymentStatus | null> {
    if (!this.paymentsByExternalReference.has(externalReference)) return null;
    return this.statusFor(externalReference, `fake-payment-${externalReference}`);
  }

  isPaymentNotFoundError(): boolean {
    return false;
  }

  parseWebhookNotification(raw: ProviderWebhookRequest): ParsedWebhook {
    const body = raw.body as { fakePaymentId?: string };
    if (!body?.fakePaymentId) return { action: 'ignore', reason: 'not a fake notification' };
    return { action: 'process', providerPaymentId: body.fakePaymentId };
  }

  verifyWebhookSignature(): boolean {
    return true;
  }

  private statusFor(externalReference: string, id: string): ProviderPaymentStatus {
    const status = this.paymentsByExternalReference.get(externalReference) ?? ProviderPaymentStatusEnum.UNKNOWN;
    return { status, rawStatus: `fake-${status.toLowerCase()}`, externalReference, id };
  }
}

/** In-memory stand-ins for the repos, just enough for the flow under test. */
function makeInMemoryServices(provider: FakeProvider, reservation: any) {
  const payments: any[] = [];
  let nextPaymentId = 1;

  const paymentRepo = {
    createPayment: jest.fn(async (payment: any) => {
      const stored = { ...payment, id: nextPaymentId++ };
      payments.push(stored);
      return stored;
    }),
    getPaymentById: jest.fn(async (id: number) => payments.find((p) => p.id === id) ?? null),
    updatePaymentStatus: jest.fn(async (id: number, status: string, paidAt?: string) => {
      const payment = payments.find((p) => p.id === id);
      if (payment) Object.assign(payment, { status, paid_at: paidAt ?? payment.paid_at });
      return payment ?? null;
    }),
    updatePaymentToProcessing: jest.fn(async (id: number, startedAt: string, checkoutId: string, checkoutUrl: string) => {
      const payment = payments.find((p) => p.id === id);
      if (payment) {
        Object.assign(payment, {
          status: PaymentStatusEnum.PROCESSING,
          processing_started_at: startedAt,
          provider_checkout_id: checkoutId,
          provider_checkout_url: checkoutUrl,
        });
      }
      return payment ?? null;
    }),
  };

  const reservationService = {
    getById: jest.fn(async () => reservation),
    confirmIfPending: jest.fn(async () => {
      if (reservation.status !== ReservationStatusEnum.PENDING) return null;
      reservation.status = ReservationStatusEnum.CONFIRMED;
      return reservation;
    }),
    update: jest.fn(),
  };

  const businessConfigService = {
    getConfig: jest.fn(async () => ({ deposit_percentage: 30 })),
  };

  return {
    payments,
    paymentService: { paymentRepo, paymentProvider: provider },
    reservationService,
    businessConfigService,
  };
}

describe('Provider-agnostic payment flow (FakeProvider)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('runs checkout → webhook approved → CONFIRMED + REMAINING without any gateway-specific code', async () => {
    const provider = new FakeProvider();
    const reservation = { id: 10, status: ReservationStatusEnum.PENDING, final_price: 5000 };
    const { payments, paymentService, reservationService, businessConfigService } =
      makeInMemoryServices(provider, reservation);

    // 1. Booking: deposit payment + checkout
    const checkoutUrl = await createDepositPayment(
      reservation.id, reservation.final_price, 'client@test.com', paymentService, businessConfigService,
    );

    expect(checkoutUrl).toBe('https://fake.gateway/pay/1');
    const deposit = payments[0];
    expect(deposit.status).toBe(PaymentStatusEnum.PROCESSING);
    expect(deposit.provider).toBe(provider.provider);
    expect(deposit.amount).toBe(1500); // 30% of 5000
    expect(deposit.method_id).toBe(PaymentMethodId.ONLINE);

    // 2. The client pays at the fake gateway
    provider.paymentsByExternalReference.set(String(deposit.id), ProviderPaymentStatusEnum.APPROVED);

    // 3. The gateway notifies us; the webhook pipeline runs on the parsed result
    const parsed = provider.parseWebhookNotification({
      headers: {}, query: {}, body: { fakePaymentId: `fake-payment-${deposit.id}` },
    });
    expect(parsed).toEqual({ action: 'process', providerPaymentId: `fake-payment-${deposit.id}` });

    const providerStatus = await provider.verifyPayment((parsed as any).providerPaymentId);
    const paymentRecord = await resolveInternalPaymentRecord(providerStatus, paymentService.paymentRepo);
    expect(paymentRecord).toBe(deposit);

    await handlePaymentStatusChange(providerStatus, paymentRecord, paymentService, reservationService);

    // 4. End state: deposit PAID, reservation CONFIRMED, REMAINING created for the balance
    expect(deposit.status).toBe(PaymentStatusEnum.PAID);
    expect(reservation.status).toBe(ReservationStatusEnum.CONFIRMED);

    const remaining = payments.find((p) => p.type === PaymentTypeEnum.REMAINING);
    expect(remaining).toBeDefined();
    expect(remaining.amount).toBe(3500); // 5000 - 1500
    expect(remaining.status).toBe(PaymentStatusEnum.PENDING);
    expect(remaining.method_id).toBe(PaymentMethodId.CASH);
  });

  it('lazy reconciliation cancels an abandoned checkout through the same contract', async () => {
    const provider = new FakeProvider();
    const reservation = { id: 20, status: ReservationStatusEnum.PENDING, final_price: 5000 };
    const { payments, paymentService, reservationService, businessConfigService } =
      makeInMemoryServices(provider, reservation);

    await createDepositPayment(
      reservation.id, reservation.final_price, 'client@test.com', paymentService, businessConfigService,
    );
    const deposit = payments[0];

    // The client never paid: the fake gateway has no payment for this reference,
    // and the PROCESSING TTL expired long ago.
    deposit.processing_started_at = '2020-01-01T10:00:00Z';

    const reconciled = await reconcileIfExpired(deposit, paymentService as any, reservationService);

    expect(reconciled.status).toBe(PaymentStatusEnum.CANCELLED);
    expect(reservationService.update).toHaveBeenCalledWith(reservation.id, expect.objectContaining({
      status: ReservationStatusEnum.CANCELLED,
      cancellation_reason: 'PROCESSING_TTL_EXPIRED_NO_PROVIDER_PAYMENT',
    }));
  });
});
