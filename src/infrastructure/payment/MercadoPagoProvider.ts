import { MercadoPagoConfig, Preference, Payment } from 'mercadopago';
import crypto from 'crypto';
import { IPaymentProvider, PaymentPreferenceData, PaymentPreferenceResult, PaymentStatus } from '../../domain/payment/IPaymentProvider';

export interface MercadoPagoProviderConfig {
  accessToken: string;
  frontendUrl: string;
  backendUrl: string;
  tenant: string;
}

export class MercadoPagoProvider implements IPaymentProvider {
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

  async createPaymentPreference(data: PaymentPreferenceData): Promise<PaymentPreferenceResult> {
    const preference = new Preference(this.client);

    // Include tenant in external_reference for webhook resolution
    const tenantExternalReference = `${this.tenant}:${data.external_reference}`;

    try {
      const payload = {
        items: data.items.map((item, index) => ({
          id: `${data.external_reference}-${index}`,
          title: item.title,
          quantity: item.quantity,
          unit_price: 10,
          currency_id: 'ARS',
        })),
        external_reference: tenantExternalReference,
        payer: data.payer_email ? { email: data.payer_email } : undefined,
        back_urls: {
          success: `${this.frontendUrl}/booking-success`,
          pending: `${this.frontendUrl}/booking-pending`,
          failure: `${this.frontendUrl}/booking-failure`
        },
        auto_return: 'approved',
        notification_url: `${this.backendUrl}/payment/webhook/${this.tenant}`,
      };

      console.log('Sending payload to MercadoPago:', JSON.stringify(payload, null, 2));

      const response = await preference.create({
        body: payload
      });

      if (!response.init_point) {
        throw new Error('Failed to generate preference init_point');
      }

      return {
        init_point: response.init_point,
        preference_id: response.id!,
      };
    } catch (error) {
      console.error('Error creating MercadoPago preference:', error);
      throw error;
    }
  }

  async verifyPayment(paymentId: string): Promise<PaymentStatus> {
    const payment = new Payment(this.client);
    try {
      const response = await payment.get({ id: Number(paymentId) });

      return {
        status: response.status || 'unknown',
        external_reference: response.external_reference || '',
        id: response.id?.toString() || paymentId.toString(),
      };
    } catch (error) {
      console.error(`Error verifying MercadoPago payment ID ${paymentId}:`, error);
      throw error;
    }
  }

  /**
   * Searches MercadoPago for payments associated with a given external_reference.
   * Used by lazy reconciliation to determine if a real payment exists in MP
   * for a PROCESSING payment whose TTL has expired.
   * Returns the most recent payment status, or null if none found.
   */
  async findPaymentByExternalReference(externalReference: string): Promise<PaymentStatus | null> {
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
        status: latest.status || 'unknown',
        external_reference: latest.external_reference || '',
        id: latest.id?.toString() || '',
      };
    } catch (error) {
      console.error(`Error searching MercadoPago payments for external_reference "${externalReference}":`, error);
      throw error;
    }
  }

  /**
   * Verifies the HMAC-SHA256 signature sent by MercadoPago in webhooks.
   * Follows the official MercadoPago webhook signature verification spec.
   */
  verifyWebhookSignature(req: any, secret: string): boolean {
    const xSignature = req.headers['x-signature'] as string;
    const xRequestId = req.headers['x-request-id'] as string;

    // Extract data.id (Webhook v2) or id (IPN)
    const queryDataId = (req.query['data.id'] || req.query['id']) as string | undefined;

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

