import { Payment, PaymentMethod } from '../models/models';

export interface IPaymentRepository {
  createPayment(payment: Omit<Payment, 'id'>): Promise<Payment>;
  getPaymentById(id: number): Promise<Payment | null>;
  getPaymentsByReservationId(reservationId: number): Promise<Payment[]>;
  updatePaymentStatus(id: number, status: string, paidAt?: string): Promise<Payment | null>;
  updatePaymentToProcessing(id: number, processingStartedAt: string, mpPreferenceId: string, mpInitPoint: string): Promise<Payment | null>;
  claimPendingPaymentForProcessing(id: number, processingStartedAt: string, mpPreferenceId: string, mpInitPoint: string): Promise<Payment | null>;
  cancelPendingAndProcessingPaymentsForReservations(reservationIds: number[]): Promise<void>;
  getPaymentMethodById(id: number): Promise<PaymentMethod | null>;
  getPaymentsByReservationIds(reservationIds: number[]): Promise<Payment[]>;
}
