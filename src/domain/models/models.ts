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
  WHATSAPP = 'WHATSAPP',
}

export enum PaymentStatusEnum {
  PAID = 'PAID',
  PENDING = 'PENDING',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
}

/** Numeric IDs for rows in the `payment_methods` table. */
export enum PaymentMethodId {
  CASH   = 1, // in-person / cash
  ONLINE = 2, // MercadoPago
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
}

export interface Reservation {
  id: number;
  user_id: number;
  field_id: number;
  availability_id: number;
  start_datetime: string;
  end_datetime: string;
  final_price: number;
  status: ReservationStatusEnum;
  source?: ReservationSourceEnum;
  created_at: string;
  cancelled_by_user_id?: number;
  cancelled_at?: string;
  attended?: boolean;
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
}
