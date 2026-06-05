export interface DailyMetrics {
  total_reservations_played: number;
  total_collected: number;
  collection_by_method: {
    cash: number;
    online: number;
  };
}

export interface IMetricsRepository {
  getMetrics(startDateUtc: string, endDateUtc: string): Promise<DailyMetrics>;
}
