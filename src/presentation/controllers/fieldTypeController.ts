import { Request, Response, NextFunction } from 'express';
import { FieldType } from '../../domain/models/models';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

interface CreateFieldTypeDTO {
  name: string;
  price_per_slot: number;
  slot_duration_minutes: number;
}

interface UpdateFieldTypeDTO {
  name?: string;
  price_per_slot?: number;
  slot_duration_minutes?: number;
}

export const listFieldTypes = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { fieldTypeService } = (res.locals.services as ServiceLocator);
    const all = await fieldTypeService.getAll();
    return res.json(all);
  } catch (err) {
    next(err);
  }
};

export const createFieldType = async (
  req: Request<{}, {}, CreateFieldTypeDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const { fieldTypeService } = (res.locals.services as ServiceLocator);
    const created = await fieldTypeService.create(req.body);
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
};

export const updateFieldType = async (
  req: Request<{ id: string }, {}, UpdateFieldTypeDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = Number(req.params.id);
    const { fieldTypeService } = (res.locals.services as ServiceLocator);
    const updated = await fieldTypeService.update(id, req.body);

    if (!updated) {
      return res.status(404).json({ message: 'FieldType not found' });
    }

    return res.json(updated);
  } catch (err) {
    next(err);
  }
};

export const deleteFieldType = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = Number(req.params.id);
    const { fieldTypeService } = (res.locals.services as ServiceLocator);

    const deleted = await fieldTypeService.delete(id);

    if (!deleted) {
      return res.status(404).json({ message: 'FieldType not found' });
    }

    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};