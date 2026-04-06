import { NextFunction, Request, Response } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

type CreatePricingRuleDTO = {
  field_type_id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  discount_percentage: number;
};

type UpdatePricingRuleDTO = Partial<CreatePricingRuleDTO>;

function validateTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
}

function isValidDayOfWeek(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 7;
}

export const listPricingRules = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { pricingRuleService } = (res.locals.services as ServiceLocator) as any;
    const all = await pricingRuleService.getAll();
    return res.json(all);
  } catch (err) {
    next(err);
  }
};

export const createPricingRule = async (
  req: Request<{}, {}, CreatePricingRuleDTO>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { pricingRuleService } = (res.locals.services as ServiceLocator) as any;
    const { field_type_id, day_of_week, start_time, end_time, discount_percentage } = req.body;

    if (!isValidDayOfWeek(day_of_week)) {
      return res.status(400).json({ message: 'day_of_week must be between 1 and 7' });
    }

    if (!validateTime(start_time) || !validateTime(end_time) || start_time >= end_time) {
      return res.status(400).json({ message: 'Invalid time range' });
    }

    if (typeof discount_percentage !== 'number' || Number.isNaN(discount_percentage) || discount_percentage < 0 || discount_percentage > 100) {
      return res.status(400).json({ message: 'discount_percentage must be between 0 and 100' });
    }

    const created = await pricingRuleService.create({
      field_type_id,
      day_of_week,
      start_time,
      end_time,
      discount_percentage,
    });

    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
};

export const updatePricingRule = async (
  req: Request<{ id: string }, {}, UpdatePricingRuleDTO>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = Number(req.params.id);
    const { pricingRuleService } = (res.locals.services as ServiceLocator) as any;

    if (req.body.day_of_week !== undefined && !isValidDayOfWeek(req.body.day_of_week)) {
      return res.status(400).json({ message: 'day_of_week must be between 1 and 7' });
    }

    if (req.body.start_time && !validateTime(req.body.start_time)) {
      return res.status(400).json({ message: 'Invalid start_time format' });
    }

    if (req.body.end_time && !validateTime(req.body.end_time)) {
      return res.status(400).json({ message: 'Invalid end_time format' });
    }

    const current = await pricingRuleService.getById(id);
    if (!current) {
      return res.status(404).json({ message: 'PricingRule not found' });
    }

    const startTime = req.body.start_time ?? current.start_time;
    const endTime = req.body.end_time ?? current.end_time;

    if (startTime >= endTime) {
      return res.status(400).json({ message: 'Invalid time range' });
    }

    const updated = await pricingRuleService.update(id, req.body);
    return res.json(updated);
  } catch (err) {
    next(err);
  }
};

export const deletePricingRule = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = Number(req.params.id);
    const { pricingRuleService } = (res.locals.services as ServiceLocator) as any;
    const deleted = await pricingRuleService.delete(id);

    if (!deleted) {
      return res.status(404).json({ message: 'PricingRule not found' });
    }

    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};
