import { MercadoPagoConfig, Preference, Payment } from 'mercadopago';
import { IPaymentProvider, PaymentPreferenceData, PaymentStatus } from '../../domain/payment/IPaymentProvider';

export class MercadoPagoProvider implements IPaymentProvider {
  private client: MercadoPagoConfig;

  constructor() {
    const accessToken = process.env.MP_ACCESS_TOKEN;
    if (!accessToken) {
      throw new Error('MP_ACCESS_TOKEN is not defined in environment variables');
    }
    this.client = new MercadoPagoConfig({ accessToken });
  }

  async createPaymentPreference(data: PaymentPreferenceData): Promise<string> {
    const preference = new Preference(this.client);

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

    try {
      const backendUrl = process.env.BACKEND_URL || 'http://localhost:3001';

      const response = await preference.create({
        body: {
          items: data.items.map((item, index) => ({
            id: `${data.external_reference}-${index}`,
            title: item.title,
            quantity: item.quantity,
            unit_price: item.unit_price,
            currency_id: 'ARS',
          })),
          external_reference: data.external_reference,
          payer: data.payer_email ? { email: data.payer_email } : undefined,
          back_urls: {
            success: `${frontendUrl}/booking-success`,
            pending: `${frontendUrl}/booking-pending`,
            failure: `${frontendUrl}/booking-failure`,
          },
          auto_return: 'approved',
          notification_url: `${backendUrl}/payment/webhook`,
        }
      });

      if (!response.init_point) {
        throw new Error('Failed to generate preference init_point');
      }

      return response.init_point;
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
}
