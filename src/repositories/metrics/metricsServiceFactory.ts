import { IMetricsRepository } from '../../domain/metrics/IMetricsRepository';

export const metricsServiceFactory = (repository: IMetricsRepository): IMetricsRepository => {
  return {
    getMetrics: async (startDateUtc: string, endDateUtc: string) => {
      return repository.getMetrics(startDateUtc, endDateUtc);
    },
  };
};
