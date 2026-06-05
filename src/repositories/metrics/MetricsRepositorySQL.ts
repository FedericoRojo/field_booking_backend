import { IMetricsRepository, DailyMetrics } from '../../domain/metrics/IMetricsRepository';
import { ReservationStatusEnum, PaymentStatusEnum, PaymentMethodId } from '../../domain/models/models';

export class MetricsRepositorySQL implements IMetricsRepository {
  private dbClient: any;

  constructor(dbClient: any) {
    this.dbClient = dbClient;
  }

  async getMetrics(startDateUtc: string, endDateUtc: string): Promise<DailyMetrics> {
    // 1. Count total reservations played (only ATTENDED) within the date range
    const reservationsResult = await this.dbClient.query(
      `
      SELECT COUNT(*) as total
      FROM "Reservation"
      WHERE start_datetime >= $1 AND start_datetime <= $2
        AND status = $3
      `,
      [startDateUtc, endDateUtc, ReservationStatusEnum.ATTENDED]
    );

    const totalReservations = parseInt(reservationsResult.rows[0].total, 10) || 0;

    // 2. Sum payments with status PAID where paid_at falls in the date range
    const paymentsResult = await this.dbClient.query(
      `
      SELECT method_id, SUM(amount) as total_amount
      FROM "Payment"
      WHERE paid_at >= $1 AND paid_at <= $2
        AND status = $3
      GROUP BY method_id
      `,
      [startDateUtc, endDateUtc, PaymentStatusEnum.PAID]
    );

    let cashCollected = 0;
    let onlineCollected = 0;

    for (const row of paymentsResult.rows) {
      const amount = parseFloat(row.total_amount) || 0;
      if (row.method_id === PaymentMethodId.CASH) {
        cashCollected += amount;
      } else if (row.method_id === PaymentMethodId.ONLINE) {
        onlineCollected += amount;
      }
    }

    return {
      total_reservations_played: totalReservations,
      total_collected: cashCollected + onlineCollected,
      collection_by_method: {
        cash: cashCollected,
        online: onlineCollected,
      },
    };
  }
}

