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
  mp_preference_id?: string | null;
  mp_init_point?: string | null;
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

export interface TenantPaymentConfig {
  id: number;
  mp_access_token: string;       // Encrypted in DB, decrypted at runtime
  mp_webhook_secret: string;     // Encrypted in DB, decrypted at runtime
  frontend_url: string;          // Tenant-specific frontend URL (for back_urls)
  backend_url: string;           // Backend URL (for notification_url)
  is_active: boolean;            // Whether online payments are enabled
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
