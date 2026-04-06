import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

interface CreateAvailabilityDTO {
  field_id: number;
  start_datetime: string;
  end_datetime: string;
}

interface UpdateAvailabilityDTO {
  field_id?: number;
  start_datetime?: string;
  end_datetime?: string;
}

function isValidISODate(value: any): boolean {
  const date = new Date(value);
  return typeof value === 'string' && !isNaN(date.getTime());
}

function toUtcIso(value: string): string {
  return new Date(value).toISOString();
}

export const listAvailabilities = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { availabilityService } = (res.locals.services as ServiceLocator);
    const all = await availabilityService.getAll();
    return res.json(all);
  } catch (err) {
    next(err);
  }
};

export const createAvailability = async (
  req:  Request<{}, {}, CreateAvailabilityDTO>, 
  res:  Response,
  next: NextFunction
) => {
  try {
    const { field_id, start_datetime, end_datetime } = req.body;
    const employee_id = (req.user as any).id;
    const { availabilityService } = (res.locals.services as ServiceLocator);

    if (!isValidISODate(start_datetime) || !isValidISODate(end_datetime)) {
      return res.status(400).json({ message: 'Invalid datetime format' });
    }

    const created = await availabilityService.create({
      field_id,
      employee_id,
      start_datetime: toUtcIso(start_datetime),
      end_datetime: toUtcIso(end_datetime),
    });

    return res.status(201).json(created);
  } catch (err) {
    if (err instanceof Error) {
      const expectedMessages = [
        'Availability overlaps with an existing one for this field',
        'Field or FieldType not found for provided field_id',
      ];
      if (expectedMessages.includes(err.message)) {
        return res.status(400).json({ message: err.message });
      }
    }
    next(err);
  }
};

export const updateAvailability = async (
  req: Request<{ id: string }, {}, UpdateAvailabilityDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = Number(req.params.id);
    const { availabilityService } = (res.locals.services as ServiceLocator);

    const normalizedUpdates: UpdateAvailabilityDTO = {
      ...req.body,
    };

    if (normalizedUpdates.start_datetime) {
      if (!isValidISODate(normalizedUpdates.start_datetime)) {
        return res.status(400).json({ message: 'Invalid start_datetime format' });
      }
      normalizedUpdates.start_datetime = toUtcIso(normalizedUpdates.start_datetime);
    }

    if (normalizedUpdates.end_datetime) {
      if (!isValidISODate(normalizedUpdates.end_datetime)) {
        return res.status(400).json({ message: 'Invalid end_datetime format' });
      }
      normalizedUpdates.end_datetime = toUtcIso(normalizedUpdates.end_datetime);
    }
    
    const updated = await availabilityService.update(id, normalizedUpdates);

    if (!updated) {
      return res.status(404).json({ message: 'Availability not found' });
    }

    return res.json(updated);
  } catch (err) {
    if (err instanceof Error) {
      const expectedMessages = [
        'Availability overlaps with an existing one for this field',
        'Cannot update availability because it would exclude existing reservations',
      ];
      if (expectedMessages.includes(err.message)) {
        return res.status(400).json({ message: err.message });
      }
    }
    next(err);
  }
};

export const deleteAvailability = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = Number(req.params.id);
    const { availabilityService } = (res.locals.services as ServiceLocator);

    const deleted = await availabilityService.delete(id);
    
    if (!deleted) {
      return res.status(404).json({ message: 'Availability not found' });
    }

    return res.status(204).send();
  } catch (err) {
    if (
      err instanceof Error &&
      (
        err.message === 'Cannot delete availability while there are reservations in this window' ||
        err.message === 'Cannot update availability because it would exclude existing reservations'
      )
    ) {
      return res.status(400).json({ message: err.message });
    }
    next(err);
  }
};
