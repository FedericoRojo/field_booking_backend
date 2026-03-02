import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

export const listTimeSlotsByFieldType = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user as any;
      const { timeSlotService } = (res.locals.services as ServiceLocator) as any;
      const items = await timeSlotService.getByFieldType(parseInt(req.params.fieldTypeID));
      return res.json(items);
    } catch (err) {
    next(err);
  }
};

export const listTimeSlotsByID = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    const { timeSlotService } = (res.locals.services as ServiceLocator) as any;
    const item = await timeSlotService.getById(id);
    if (!item) return res.status(404).json({ message: 'TimeSlot not found' });
    return res.json(item);
  } catch (err) {
    next(err);
  }
};

export const listTimeSlotsByFieldAndRange = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const fieldId = Number(req.query.fieldId);
    const startUtc = String(req.query.startUtc || '');
    const endUtc = String(req.query.endUtc || '');

    if (!fieldId || !startUtc || !endUtc) {
      return res.status(400).json({ message: 'fieldId, startUtc and endUtc are required' });
    }

    const start = new Date(startUtc);
    const end = new Date(endUtc);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ message: 'Invalid date range' });
    }

    const { timeSlotService } = (res.locals.services as ServiceLocator) as any;
    const items = await timeSlotService.getByFieldAndRange(fieldId, start.toISOString(), end.toISOString());
    return res.json(items);
  } catch (err) {
    next(err);
  }
};
