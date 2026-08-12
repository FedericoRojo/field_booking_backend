import { PaymentProviderEnum } from '../models/models';

/**
 * The contract every payment gateway must satisfy. Nothing outside
 * `infrastructure/payment/` should know which gateway is in use: the domain
 * speaks in the types below, and each provider translates to and from whatever
 * its API happens to call things.
 *
 * See docs/payment-state-machine.md for how these statuses drive
 * Reservation/Payment transitions.
 */

/**
 * Gateway payment statuses, normalized. Providers map their own vocabulary onto
 * these (MercadoPago's 'approved' → APPROVED, 'in_process' → IN_PROCESS, ...)
 * so the reconciliation and webhook logic never branches on a gateway's strings.
 */
export enum ProviderPaymentStatusEnum {
  APPROVED = 'APPROVED',
  PENDING = 'PENDING',
  IN_PROCESS = 'IN_PROCESS',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  REFUNDED = 'REFUNDED',
  /** The gateway reported something we don't model. Treated as terminal. */
  UNKNOWN = 'UNKNOWN',
}

export interface CheckoutItem {
  title: string;
  unit_price: number;
  quantity: number;
}

export interface CheckoutRequest {
  items: CheckoutItem[];
  /** Our internal Payment id — how we find the payment again on the way back. */
  externalReference: string;
  payerEmail?: string;
}

export interface CheckoutResult {
  /** Gateway-side id of the checkout (MercadoPago: the preference id). */
  checkoutId: string;
  /** URL to redirect the client to in order to pay. */
  checkoutUrl: string;
}

export interface ProviderPaymentStatus {
  status: ProviderPaymentStatusEnum;
  /** The gateway's own status string. For logging only — never branch on it. */
  rawStatus: string;
  externalReference: string;
  /** Gateway-side payment id. */
  id: string;
}

/**
 * A webhook request reduced to plain data, so providers never touch Express.
 */
export interface ProviderWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
  body: unknown;
}

/**
 * What the caller should do with an incoming webhook:
 * - `process`: a real payment notification, go resolve it
 * - `ignore`:  a notification we don't care about (respond 200, do nothing)
 * - `invalid`: malformed notification (respond 400)
 */
export type ParsedWebhook =
  | { action: 'process'; providerPaymentId: string }
  | { action: 'ignore'; reason?: string }
  | { action: 'invalid'; reason: string };

export interface IPaymentProvider {
  /** Which gateway this instance talks to. */
  readonly provider: PaymentProviderEnum;

  /** Creates a hosted checkout and returns where to send the client. */
  createCheckout(data: CheckoutRequest): Promise<CheckoutResult>;

  /** Looks up a payment by its gateway-side id. */
  verifyPayment(providerPaymentId: string): Promise<ProviderPaymentStatus>;

  /**
   * Looks up the most recent payment for one of our external references.
   * Used by lazy reconciliation to find out what really happened to a
   * PROCESSING payment whose TTL expired. Null when the gateway has no payment.
   */
  findPaymentByExternalReference(externalReference: string): Promise<ProviderPaymentStatus | null>;

  /**
   * Whether an error thrown by verifyPayment means "the gateway has no such
   * payment" (as opposed to a network/API failure). Keeps each gateway's error
   * shape from leaking into the webhook handler.
   */
  isPaymentNotFoundError(error: unknown): boolean;

  /** Extracts the gateway payment id from a webhook, or says to skip it. */
  parseWebhookNotification(raw: ProviderWebhookRequest): ParsedWebhook;

  /** Verifies the webhook came from the gateway and not from someone else. */
  verifyWebhookSignature(raw: ProviderWebhookRequest, secret: string): boolean;
}
