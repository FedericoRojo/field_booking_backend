export interface PaymentPreferenceData {
  items: {
    title: string;
    unit_price: number;
    quantity: number;
  }[];
  external_reference: string;
  payer_email?: string;
}

export interface PaymentWebhookData {
  id: string;
  type: string;
  data: {
    id: string;
  };
}

export interface PaymentStatus {
  status: string; // e.g., 'approved', 'pending', 'rejected'
  external_reference: string;
  id: string;
}

export interface IPaymentProvider {
  createPaymentPreference(data: PaymentPreferenceData): Promise<string>;
  verifyPayment(paymentId: string): Promise<PaymentStatus>;
  verifyWebhookSignature(req: unknown, secret: string): boolean;
}
