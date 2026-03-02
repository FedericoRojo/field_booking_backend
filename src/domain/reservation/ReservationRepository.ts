import { Reservation } from '../models/models';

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
    reservation_created_at: string | null;
    user_name: string | null;
    user_phone: string | null;
    user_email: string | null;
}

export interface IReservationRepository {
    create: (payload: Omit<Reservation, 'id' | 'created_at'>) => Promise<Reservation>;
    getById: (id: number) => Promise<Reservation | null>;
    getAll: () => Promise<Reservation[]>;
    getAllByUser: (userId: number) => Promise<Reservation[]>;
    getAdminSchedule: (startUtc: string, endUtc: string) => Promise<AdminScheduleRow[]>;
    update: (id: number, updates: Partial<Reservation>) => Promise<Reservation | null>;
    delete: (id: number) => Promise<boolean>;
}
