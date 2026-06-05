import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

export async function getMetrics(req: Request, res: Response, next: NextFunction) {
  try {
    const services = res.locals.services as ServiceLocator;
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required' });
    }

    const metrics = await services.metricsService.getMetrics(
      startDate as string,
      endDate as string
    );

    res.json(metrics);
  } catch (error) {
    next(error);
  }
}
