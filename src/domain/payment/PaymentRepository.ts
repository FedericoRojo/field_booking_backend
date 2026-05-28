import { Payment, PaymentMethod } from '../models/models';

export interface IPaymentRepository {
  createPayment(payment: Omit<Payment, 'id'>): Promise<Payment>;
  getPaymentById(id: number): Promise<Payment | null>;
  getPaymentsByReservationId(reservationId: number): Promise<Payment[]>;
  updatePaymentStatus(id: number, status: string, paidAt?: string): Promise<Payment | null>;
  failPendingPaymentsForReservations(reservationIds: number[]): Promise<void>;
  getPaymentMethodById(id: number): Promise<PaymentMethod | null>;
  getPaymentsByReservationIds(reservationIds: number[]): Promise<Payment[]>;
}
