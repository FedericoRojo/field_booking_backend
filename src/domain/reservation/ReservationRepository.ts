import { Reservation, PaymentTypeEnum } from '../models/models';

export interface CreateIntervalReservationPayload {
    user_id?: number | null;
    field_id: number;
    start_datetime: string;
    end_datetime: string;
    final_price: number;
    status?: string;
    source?: 'WEB' | 'MANUAL';
}

export interface CreateAdminManualReservationPayload {
    reservation: {
        user_id: null;
        field_id: number;
        start_datetime: string;
        end_datetime: string;
        final_price: number;
        status: string;
        source: 'MANUAL';
    };
    guestData: {
        name: string;
        phone: string;
    };
    payments: Array<{
        amount: number;
        method_id: number;
        status: string;
        paid_at: string | null;
        external_reference: string;
        type: PaymentTypeEnum;
    }>;
}

export interface PaginatedResult<T> {
    data: T[];
    total: number;
    page: number;
    limit: number;
}

export interface AdminScheduleRow {
    slot_id: number;
    availability_id: number;
    slot_start_datetime: string;
    slot_end_datetime: string;
    field_id: number;
    field_name: string;
    reservation_id: number | null;
    reservation_user_id: number | null;
    reservation_status: string | null;
    reservation_source: 'WEB' | 'MANUAL' | null;
    reservation_created_at: string | null;
    reservation_final_price: number | null;
    user_name: string | null;
    user_phone: string | null;
    user_email: string | null;
}

export interface IReservationRepository {
    create: (payload: Omit<Reservation, 'id' | 'created_at'>) => Promise<Reservation>;
    createInterval: (payload: CreateIntervalReservationPayload) => Promise<Reservation>;
    createAdminManualReservationTransaction: (payload: CreateAdminManualReservationPayload) => Promise<Reservation>;
    createBulkAdminManualReservationsTransaction: (payloads: CreateAdminManualReservationPayload[]) => Promise<Reservation[]>;
    getBookedIntervalsByFieldAndRange: (fieldId: number, startUtc: string, endUtc: string) => Promise<Array<{
        start_datetime: string;
        end_datetime: string;
    }>>;
    getById: (id: number) => Promise<Reservation | null>;
    getAll: () => Promise<Reservation[]>;
    getAllByUser: (userId: number) => Promise<Reservation[]>;
    getAllByUserPaginated: (userId: number, page: number, limit: number, status?: string) => Promise<PaginatedResult<Reservation>>;
    getAdminSchedule: (startUtc: string, endUtc: string) => Promise<AdminScheduleRow[]>;
    update: (id: number, updates: Partial<Reservation>) => Promise<Reservation | null>;
    confirmIfPending: (id: number) => Promise<Reservation | null>;
    delete: (id: number) => Promise<boolean>;
    cancelStalePendingReservations: (timeoutMinutes: number) => Promise<number[]>;
}
