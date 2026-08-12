// src/models/index.ts

export enum RoleEnum {
  BASIC = 'BASIC',
  ADMIN = 'ADMIN',
}

export enum TimeSlotStatusEnum {
  OPEN = 'OPEN',
  BOOKED = 'BOOKED',
  BLOCKED = 'BLOCKED',
}

export enum ReservationStatusEnum {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED',
  NO_SHOW = 'NO_SHOW',
  ATTENDED = 'ATTENDED',
}

export enum ReservationSourceEnum {
  WEB = 'WEB',
  MANUAL = 'MANUAL',
}

export enum PaymentStatusEnum {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  PAID = 'PAID',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
  CANCELLED = 'CANCELLED',
}

export enum PaymentTypeEnum {
  DEPOSIT = 'deposit',
  REMAINING = 'remaining',
}

export enum PaymentMethodId {
  CASH = 1,
  ONLINE = 2,
}

/**
 * Payment gateways the app can talk to. Mirrors the `payment_provider_enum`
 * database type — adding a gateway means extending both, plus registering an
 * IPaymentProvider implementation in infrastructure/payment/paymentProviderRegistry.ts.
 */
export enum PaymentProviderEnum {
  MERCADO_PAGO = 'mercadopago',
}

export interface Role {
  id: number;
  name: RoleEnum;
}

export interface User {
  id: number;
  role_id: RoleEnum;
  name: string;
  phone?: string;
  email: string;
  is_reliable: boolean;
  created_at: string; // ISO timestamp
}

export interface UserWithLocalAuth extends User {
  localAuth?: LocalAuth;
}

export interface AuthProvider {
  id: number;
  name: string;
}

export interface ExternalAuth {
  id: number;
  user_id: number;
  provider_id: number;
  provider_user_id?: string;
  created_at: string;
}

export interface LocalAuth {
  id: number;
  user_id: number;
  password_hash: string;
  password_salt: string;
  created_at: string;
}


export interface PricingRule {
  id: number;
  field_type_id: number;
  day_of_week: number; // 1 (Monday) to 7 (Sunday)
  start_time: string; // HH:MM:SS
  end_time: string;   // HH:MM:SS
  discount_percentage: number;
  created_at: string;
}

export interface FieldType {
  id: number;
  name: string;
}

export interface FieldTypeDurationPrice {
  id: number;
  field_type_id: number;
  slot_duration_minutes: number;
  price_per_slot: number;
}

export interface Field {
  id: number;
  name: string;
  field_type_id: number;
}

export interface Availability {
  id: number;
  field_id: number;
  employee_id: number;
  start_datetime: string;
  end_datetime: string;
  is_deleted?: boolean;
}

export interface Reservation {
  id: number;
  user_id?: number | null;
  field_id: number;
  availability_id: number;
  start_datetime: string;
  end_datetime: string;
  final_price: number;
  status: ReservationStatusEnum;
  source?: ReservationSourceEnum;
  created_at: string;
  cancelled_by_user_id?: number | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  attended?: boolean;
}

export interface GuestData {
  id: number;
  reservation_id: number;
  name: string;
  phone: string;
}

export interface BookingIntervalOption {
  start_datetime: string;
  end_datetime: string;
  status: TimeSlotStatusEnum;
  price: number;
}

export interface PaymentMethod {
  id: number;
  name: string;
  display_name: string;
  enabled: boolean;
}

export interface Payment {
  id: number;
  reservation_id: number;
  amount: number;
  paid_at: string | null;
  method_id: number;
  status: PaymentStatusEnum;
  external_reference?: string;
  type: PaymentTypeEnum;
  processing_started_at?: string | null;
  /** Gateway handling this payment. Null for cash payments. */
  provider?: PaymentProviderEnum | null;
  /** Gateway-side id of the checkout (MercadoPago: the preference id). */
  provider_checkout_id?: string | null;
  /** URL the client is redirected to in order to pay (MercadoPago: init_point). */
  provider_checkout_url?: string | null;
}

export interface PaymentSummary {
  deposit_amount: number;    // amount del payment de tipo DEPOSIT
  deposit_paid: boolean;     // existe al menos un DEPOSIT con status PAID
  remaining_amount: number;  // final_price - deposit_amount
  remaining_paid: boolean;   // existe al menos un REMAINING con status PAID
  total_paid: number;        // suma de amounts de todos los payments con status PAID
}

export interface ReservationWithPaymentSummary extends Reservation {
  payment_summary: PaymentSummary;
}

/**
 * Credentials for one payment gateway of one tenant. A tenant may have several
 * gateways configured, but at most one with `is_active` — that is the one the
 * booking flow charges through (enforced by ux_payment_provider_single_active).
 *
 * The column names are deliberately gateway-neutral: every gateway we integrate
 * is OAuth2 and fits this shape. Anything genuinely specific goes in `extra`.
 */
export interface TenantPaymentProviderConfig {
  id: number;
  provider: PaymentProviderEnum;
  access_token: string | null;   // Encrypted in DB, decrypted at runtime
  webhook_secret: string;        // Encrypted in DB, decrypted at runtime
  // OAuth fields — null for gateways configured manually with a static access
  // token (those tokens never expire, so no refresh runs).
  refresh_token: string | null;  // Encrypted in DB, decrypted at runtime. Rotates on every refresh.
  account_id: string | null;     // Gateway-side account ID of the connected seller
  public_key: string | null;
  token_expires_at: string | null; // When access_token expires; NULL = static token, never refresh
  live_mode: boolean | null;       // Whether the connected account operates in live (real money) mode
  frontend_url: string;          // Tenant-specific frontend URL (for return URLs)
  backend_url: string;           // Backend URL (for the webhook notification URL)
  is_active: boolean;            // Whether this is the gateway currently taking payments
  extra: Record<string, unknown>; // Escape hatch for gateway-specific settings
  created_at: string;
  updated_at: string;
}

export interface TenantProfile {
  id: number;
  name: string;
  logo_url: string | null;
  address: string | null;
  phone: string | null;
  timezone: string;
  frontend_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface TenantBusinessConfig {
  id: number;
  min_booking_anticipation_minutes: number;
  max_booking_anticipation_days: number;
  min_cancellation_hours: number;
  deposit_percentage: number;    // Deposit percentage charged as a down payment
  created_at: string;
  updated_at: string;
}
