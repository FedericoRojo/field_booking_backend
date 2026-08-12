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
      INSERT INTO "Payment" (reservation_id, amount, paid_at, method_id, status, external_reference, type, provider)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *;
    `;
    const values = [
      payment.reservation_id,
      payment.amount,
      payment.paid_at,
      payment.method_id,
      payment.status,
      payment.external_reference || null,
      payment.type,
      payment.provider || null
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

  async updatePaymentToProcessing(
    id: number,
    processingStartedAt: string,
    checkoutId: string,
    checkoutUrl: string,
  ): Promise<Payment | null> {
    const query = `
      UPDATE "Payment"
      SET status = 'PROCESSING',
          processing_started_at = $2,
          provider_checkout_id = $3,
          provider_checkout_url = $4
      WHERE id = $1
      RETURNING *
    `;
    const result = await this.dbClient.query(query, [id, processingStartedAt, checkoutId, checkoutUrl]);
    return result.rows[0] || null;
  }

  /**
   * Atomically transitions a payment from PENDING → PROCESSING.
   * Returns null if the payment is no longer in PENDING status (another caller won the race).
   * This prevents double checkout creation in concurrent retryPayment() calls.
   */
  async claimPendingPaymentForProcessing(
    id: number,
    processingStartedAt: string,
    checkoutId: string,
    checkoutUrl: string,
  ): Promise<Payment | null> {
    const query = `
      UPDATE "Payment"
      SET status = 'PROCESSING',
          processing_started_at = $2,
          provider_checkout_id = $3,
          provider_checkout_url = $4
      WHERE id = $1 AND status = 'PENDING'
      RETURNING *
    `;
    const result = await this.dbClient.query(query, [id, processingStartedAt, checkoutId, checkoutUrl]);
    return result.rows[0] || null;
  }

  async getPaymentMethodById(id: number): Promise<PaymentMethod | null> {
    const query = 'SELECT * FROM "PaymentMethod" WHERE id = $1';
    const result = await this.dbClient.query(query, [id]);
    return result.rows[0] || null;
  }

  async cancelPendingAndProcessingPaymentsForReservations(reservationIds: number[]): Promise<void> {
    if (reservationIds.length === 0) return;
    const placeholders = reservationIds.map((_, i) => `$${i + 1}`).join(',');
    const query = `
      UPDATE "Payment"
      SET status = 'CANCELLED'
      WHERE status IN ('PENDING', 'PROCESSING') AND reservation_id IN (${placeholders})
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

