import { NextFunction, Request, Response } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

type CreateFieldTypeDurationPriceDTO = {
  field_type_id: number;
  slot_duration_minutes: number;
  price_per_slot: number;
};

type UpdateFieldTypeDurationPriceDTO = Partial<CreateFieldTypeDurationPriceDTO>;

function isPositiveInt(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) > 0;
}

function isNonNegativeNumber(value: unknown): boolean {
  return typeof value === 'number' && !Number.isNaN(value) && value >= 0;
}

export const listFieldTypeDurationPrices = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const fieldTypeId = req.query.field_type_id ? Number(req.query.field_type_id) : undefined;
    if (fieldTypeId !== undefined && !isPositiveInt(fieldTypeId)) {
      return res.status(400).json({ message: 'field_type_id must be a positive integer' });
    }

    const { fieldTypeDurationPriceService } = (res.locals.services as ServiceLocator) as any;
    const rows = await fieldTypeDurationPriceService.getAll(fieldTypeId);
    return res.json(rows);
  } catch (err) {
    next(err);
  }
};

export const createFieldTypeDurationPrice = async (
  req: Request<{}, {}, CreateFieldTypeDurationPriceDTO>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { field_type_id, slot_duration_minutes, price_per_slot } = req.body;

    if (!isPositiveInt(field_type_id) || !isPositiveInt(slot_duration_minutes) || !isNonNegativeNumber(price_per_slot)) {
      return res.status(400).json({ message: 'field_type_id and slot_duration_minutes must be positive integers, and price_per_slot must be >= 0' });
    }

    const { fieldTypeDurationPriceService } = (res.locals.services as ServiceLocator) as any;
    const created = await fieldTypeDurationPriceService.create({ field_type_id, slot_duration_minutes, price_per_slot });
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
};

export const updateFieldTypeDurationPrice = async (
  req: Request<{ id: string }, {}, UpdateFieldTypeDurationPriceDTO>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = Number(req.params.id);
    if (!isPositiveInt(id)) {
      return res.status(400).json({ message: 'Invalid id' });
    }

    if (req.body.field_type_id !== undefined && !isPositiveInt(req.body.field_type_id)) {
      return res.status(400).json({ message: 'field_type_id must be a positive integer' });
    }

    if (req.body.slot_duration_minutes !== undefined && !isPositiveInt(req.body.slot_duration_minutes)) {
      return res.status(400).json({ message: 'slot_duration_minutes must be a positive integer' });
    }

    if (req.body.price_per_slot !== undefined && !isNonNegativeNumber(req.body.price_per_slot)) {
      return res.status(400).json({ message: 'price_per_slot must be >= 0' });
    }

    const { fieldTypeDurationPriceService } = (res.locals.services as ServiceLocator) as any;
    const updated = await fieldTypeDurationPriceService.update(id, req.body);
    if (!updated) {
      return res.status(404).json({ message: 'FieldTypeDurationPrice not found' });
    }

    return res.json(updated);
  } catch (err) {
    next(err);
  }
};

export const deleteFieldTypeDurationPrice = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = Number(req.params.id);
    if (!isPositiveInt(id)) {
      return res.status(400).json({ message: 'Invalid id' });
    }

    const { fieldTypeDurationPriceService } = (res.locals.services as ServiceLocator) as any;
    const deleted = await fieldTypeDurationPriceService.delete(id);
    if (!deleted) {
      return res.status(404).json({ message: 'FieldTypeDurationPrice not found' });
    }

    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};
