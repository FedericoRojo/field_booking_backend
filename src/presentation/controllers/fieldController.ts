import { Request, Response, NextFunction } from 'express';
import { Field } from '../../domain/models/models';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

interface CreateFieldDTO {
  name: string;
  field_type_id: number;
}

interface UpdateFieldDTO {
  name?: string;
  field_type_id?: number;
}

export const listFields = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { fieldService } = (res.locals.services as ServiceLocator);
    const all = await fieldService.getAll();
    return res.json(all);
  } catch (err) {
    next(err);
  }
};

export const createField = async (
  req: Request<{}, {}, CreateFieldDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const { fieldService } = (res.locals.services as ServiceLocator);
    const created = await fieldService.create(req.body);
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
};

export const updateField = async (
  req: Request<{ id: string }, {}, UpdateFieldDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = Number(req.params.id);
    const { fieldService } = (res.locals.services as ServiceLocator);
    const updated = await fieldService.update(id, req.body);

    if (!updated) {
      return res.status(404).json({ message: 'Field not found' });
    }

    return res.json(updated);
  } catch (err) {
    next(err);
  }
};

export const deleteField = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = Number(req.params.id);
    const { fieldService } = (res.locals.services as ServiceLocator);

    const deleted = await fieldService.delete(id);

    if (!deleted) {
      return res.status(404).json({ message: 'Field not found' });
    }

    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};
