import { MercadoPagoConfig, Preference, Payment } from 'mercadopago';
import crypto from 'crypto';
import { PaymentProviderEnum } from '../../domain/models/models';
import {
  CheckoutRequest,
  CheckoutResult,
  IPaymentProvider,
  ParsedWebhook,
  ProviderPaymentStatus,
  ProviderPaymentStatusEnum,
  ProviderWebhookRequest,
} from '../../domain/payment/IPaymentProvider';

export interface MercadoPagoProviderConfig {
  accessToken: string;
  frontendUrl: string;
  backendUrl: string;
  tenant: string;
}

/**
 * Translates MercadoPago's payment statuses into the domain's vocabulary.
 * Anything MP reports that we don't model (e.g. 'in_mediation', 'charged_back')
 * becomes UNKNOWN, which callers treat as terminal.
 */
function toProviderPaymentStatus(mpStatus: string | undefined): ProviderPaymentStatusEnum {
  switch (mpStatus) {
    case 'approved': return ProviderPaymentStatusEnum.APPROVED;
    case 'pending': return ProviderPaymentStatusEnum.PENDING;
    case 'in_process': return ProviderPaymentStatusEnum.IN_PROCESS;
    case 'rejected': return ProviderPaymentStatusEnum.REJECTED;
    case 'cancelled': return ProviderPaymentStatusEnum.CANCELLED;
    case 'refunded': return ProviderPaymentStatusEnum.REFUNDED;
    default: return ProviderPaymentStatusEnum.UNKNOWN;
  }
}

export class MercadoPagoProvider implements IPaymentProvider {
  readonly provider = PaymentProviderEnum.MERCADO_PAGO;

  private client: MercadoPagoConfig;
  private frontendUrl: string;
  private backendUrl: string;
  private tenant: string;

  constructor(config: MercadoPagoProviderConfig) {
    if (!config.accessToken) {
      throw new Error('MercadoPago access token is required');
    }
    this.client = new MercadoPagoConfig({ accessToken: config.accessToken });
    this.frontendUrl = config.frontendUrl;
    this.backendUrl = config.backendUrl;
    this.tenant = config.tenant;
  }

  async createCheckout(data: CheckoutRequest): Promise<CheckoutResult> {
    const preference = new Preference(this.client);

    // Include tenant in external_reference for webhook resolution
    const tenantExternalReference = `${this.tenant}:${data.externalReference}`;

    try {
      const payload = {
        items: data.items.map((item, index) => ({
          id: `${data.externalReference}-${index}`,
          title: item.title,
          quantity: item.quantity,
          // TODO(TEMPORAL - REVERTIR ANTES DE ONBOARDING): se cobra $10 fijo para poder
          // probar el flujo completo con una cuenta real sin pagar la seña real.
          // El monto real sigue guardándose en Payment.amount. Volver a `item.unit_price`.
          unit_price: 10,
          currency_id: 'ARS',
        })),
        external_reference: tenantExternalReference,
        payer: data.payerEmail ? { email: data.payerEmail } : undefined,
        back_urls: {
          success: `${this.frontendUrl}/booking-success`,
          pending: `${this.frontendUrl}/booking-pending`,
          failure: `${this.frontendUrl}/booking-failure`
        },
        auto_return: 'approved',
        notification_url: `${this.backendUrl}/payment/webhook/${this.provider}/${this.tenant}`,
      };

      console.log('Sending payload to MercadoPago:', JSON.stringify(payload, null, 2));

      const response = await preference.create({
        body: payload
      });

      if (!response.init_point) {
        throw new Error('Failed to generate preference init_point');
      }

      return {
        checkoutUrl: response.init_point,
        checkoutId: response.id!,
      };
    } catch (error) {
      console.error('Error creating MercadoPago preference:', error);
      throw error;
    }
  }

  async verifyPayment(providerPaymentId: string): Promise<ProviderPaymentStatus> {
    const payment = new Payment(this.client);
    try {
      const response = await payment.get({ id: Number(providerPaymentId) });

      return {
        status: toProviderPaymentStatus(response.status),
        rawStatus: response.status || 'unknown',
        externalReference: response.external_reference || '',
        id: response.id?.toString() || providerPaymentId.toString(),
      };
    } catch (error) {
      console.error(`Error verifying MercadoPago payment ID ${providerPaymentId}:`, error);
      throw error;
    }
  }

  /**
   * Searches MercadoPago for payments associated with a given external_reference.
   * Used by lazy reconciliation to determine if a real payment exists in MP
   * for a PROCESSING payment whose TTL has expired.
   * Returns the most recent payment status, or null if none found.
   */
  async findPaymentByExternalReference(externalReference: string): Promise<ProviderPaymentStatus | null> {
    const payment = new Payment(this.client);
    try {
      const tenantExternalReference = `${this.tenant}:${externalReference}`;
      const response = await payment.search({
        options: {
          criteria: 'desc',
          sort: 'date_created',
          external_reference: tenantExternalReference,
        },
      });

      const results = (response as any)?.results ?? [];
      if (results.length === 0) {
        return null;
      }

      // Return the most recent payment
      const latest = results[0];
      return {
        status: toProviderPaymentStatus(latest.status),
        rawStatus: latest.status || 'unknown',
        externalReference: latest.external_reference || '',
        id: latest.id?.toString() || '',
      };
    } catch (error) {
      console.error(`Error searching MercadoPago payments for external_reference "${externalReference}":`, error);
      throw error;
    }
  }

  /**
   * MercadoPago reports a missing payment either as an HTTP 404 or as an error
   * object carrying `error: 'not_found'`.
   */
  isPaymentNotFoundError(error: unknown): boolean {
    const mpError = error as { status?: number; error?: string; cause?: Array<{ code?: number }> } | null;
    const statusCode = mpError?.status ?? mpError?.cause?.[0]?.code;
    return statusCode === 404 || mpError?.error === 'not_found';
  }

  /**
   * MercadoPago notifies with Webhook v2 (`{type, data:{id}}` in the body) or
   * legacy IPN (`?id=` / `?data.id=` in the query). Anything that isn't a
   * payment notification is ignored.
   */
  parseWebhookNotification(raw: ProviderWebhookRequest): ParsedWebhook {
    const body = (raw.body || {}) as { id?: unknown; type?: unknown; data?: { id?: unknown } };
    const queryDataId = raw.query['data.id'];

    if (body.type !== 'payment' && !queryDataId) {
      return { action: 'ignore', reason: `Not a payment notification (type="${String(body.type)}")` };
    }

    const providerPaymentId = String(body.data?.id ?? queryDataId ?? body.id ?? '');
    if (!providerPaymentId) {
      return { action: 'invalid', reason: 'Missing payment ID' };
    }

    return { action: 'process', providerPaymentId };
  }

  /**
   * Verifies the HMAC-SHA256 signature sent by MercadoPago in webhooks.
   * Follows the official MercadoPago webhook signature verification spec.
   */
  verifyWebhookSignature(raw: ProviderWebhookRequest, secret: string): boolean {
    const xSignature = raw.headers['x-signature'] as string;
    const xRequestId = raw.headers['x-request-id'] as string;

    // Extract data.id (Webhook v2) or id (IPN)
    const queryDataId = (raw.query['data.id'] || raw.query['id']) as string | undefined;

    if (!xSignature) {
      console.log('[Webhook] Missing x-signature header.');
      return false;
    }

    let ts = '';
    let v1 = '';

    for (const part of xSignature.split(',')) {
      const [key, ...rest] = part.trim().split('=');
      const value = rest.join('=');
      if (key.trim() === 'ts') ts = value.trim();
      if (key.trim() === 'v1') v1 = value.trim();
    }

    if (!ts || !v1) {
      console.log('[Webhook] x-signature header missing ts or v1.');
      return false;
    }

    // Build manifest dynamically following MercadoPago docs
    let manifest = '';

    if (queryDataId) {
      manifest += `id:${queryDataId};`;
    }

    if (xRequestId) {
      manifest += `request-id:${xRequestId};`;
    }

    manifest += `ts:${ts};`;

    console.log(`[Webhook] Built manifest: "${manifest}"`);

    const expectedHash = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
    const match = expectedHash === v1;

    console.log(`[Webhook] HMAC validation: ${match ? '✅ MATCH' : '❌ FAILED'}`);

    return match;
  }
}
