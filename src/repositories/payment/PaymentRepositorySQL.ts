import { Pool } from 'pg';
import { Payment, PaymentMethod } from '../../domain/models/models';
import { IPaymentRepository } from '../../domain/payment/PaymentRepository';

export class PaymentRepositorySQL implements IPaymentRepository {
  private dbClient: Pool;

  constructor(dbClient: Pool) {
    this.dbClient = dbClient;
  }

  async createPayment(payment: Omit<Payment, 'id'>): Promise<Payment> {
    const query = `
      INSERT INTO "Payment" (reservation_id, amount, paid_at, method_id, status, external_reference, type)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *;
    `;
    const values = [
      payment.reservation_id,
      payment.amount,
      payment.paid_at,
      payment.method_id,
      payment.status,
      payment.external_reference || null,
      payment.type
    ];
    console.log("INSERTING PAYMENT VALUES: ", values);

    const result = await this.dbClient.query(query, values);
    return result.rows[0];
  }

  async getPaymentById(id: number): Promise<Payment | null> {
    const query = 'SELECT * FROM "Payment" WHERE id = $1';
    const result = await this.dbClient.query(query, [id]);
    return result.rows[0] || null;
  }

  async getPaymentsByReservationId(reservationId: number): Promise<Payment[]> {
    const query = 'SELECT * FROM "Payment" WHERE reservation_id = $1 ORDER BY id ASC';
    const result = await this.dbClient.query(query, [reservationId]);
    return result.rows;
  }

  async updatePaymentStatus(id: number, status: string, paidAt?: string): Promise<Payment | null> {
    const query = paidAt
      ? 'UPDATE "Payment" SET status = $1, paid_at = $3 WHERE id = $2 RETURNING *'
      : 'UPDATE "Payment" SET status = $1 WHERE id = $2 RETURNING *';
    const values = paidAt ? [status, id, paidAt] : [status, id];
    const result = await this.dbClient.query(query, values);
    return result.rows[0] || null;
  }

  async getPaymentMethodById(id: number): Promise<PaymentMethod | null> {
    const query = 'SELECT * FROM "PaymentMethod" WHERE id = $1';
    const result = await this.dbClient.query(query, [id]);
    return result.rows[0] || null;
  }

  async failPendingPaymentsForReservations(reservationIds: number[]): Promise<void> {
    if (reservationIds.length === 0) return;
    const placeholders = reservationIds.map((_, i) => `$${i + 1}`).join(',');
    const query = `
      UPDATE "Payment"
      SET status = 'FAILED'
      WHERE status = 'PENDING' AND reservation_id IN (${placeholders})
    `;
    await this.dbClient.query(query, reservationIds);
  }

  async getPaymentsByReservationIds(reservationIds: number[]): Promise<Payment[]> {
    if (reservationIds.length === 0) return [];
    const placeholders = reservationIds.map((_, i) => `$${i + 1}`).join(',');
    const query = `SELECT * FROM "Payment" WHERE reservation_id IN (${placeholders}) ORDER BY id ASC`;
    const result = await this.dbClient.query(query, reservationIds);
    return result.rows;
  }
}
