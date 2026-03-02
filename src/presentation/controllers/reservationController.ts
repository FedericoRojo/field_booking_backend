import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

function isValidTimeHHMM(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function parseDateOnlyUTC(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function getIsoDayOfWeekUTC(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

function getUtcHHMM(value: string): string {
  const date = new Date(value);
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function enumerateUtcDates(start: Date, end: Date): Date[] {
  const dates: Date[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    dates.push(new Date(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export const listReservations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user as any;
    const { reservationService } = (res.locals.services as ServiceLocator) as any;
    const items = user.role_id === 'ADMIN'
      ? await reservationService.getAll()
      : await reservationService.getAllByUser(user.id);
    return res.json(items);
  } catch (err) {
    next(err);
  }
};

export const getAdminSchedule = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user as any;
    if (user.role_id !== 'ADMIN') {
      return res.status(403).json({ message: 'Forbidden' });
    }

    const { startUtc, endUtc } = req.query as { startUtc?: string; endUtc?: string };
    if (!startUtc || !endUtc) {
      return res.status(400).json({ message: 'startUtc and endUtc are required' });
    }

    const start = new Date(startUtc);
    const end = new Date(endUtc);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ message: 'Invalid date range' });
    }

    const { reservationService, fieldService } = (res.locals.services as ServiceLocator) as any;
    const [rows, fields] = await Promise.all([
      reservationService.getAdminSchedule(start.toISOString(), end.toISOString()),
      fieldService.getAll(),
    ]);

    const timeSlots = rows.map((row: any) => {
      const base = {
        id: row.slot_id,
        availability_id: row.availability_id,
        start_datetime: row.slot_start_datetime,
        end_datetime: row.slot_end_datetime,
        fieldId: row.field_id,
      };

      if (!row.reservation_id) return base;

      return {
        ...base,
        reservation: {
          id: row.reservation_id,
          user_id: row.reservation_user_id,
          timeslot_id: row.slot_id,
          status: row.reservation_status,
          created_at: row.reservation_created_at,
          user: {
            id: row.reservation_user_id,
            name: row.user_name,
            phone: row.user_phone,
            email: row.user_email,
          },
        },
      };
    });

    return res.json({ fields, timeSlots });
  } catch (err) {
    next(err);
  }
};

export const getAdminUserByEmail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUser = req.user as any;
    if (authUser.role_id !== 'ADMIN') {
      return res.status(403).json({ message: 'Forbidden' });
    }

    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ message: 'email is required' });
    }

    const { userService } = (res.locals.services as ServiceLocator) as any;
    const user = await userService.getByEmail(email);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role_id: user.role_id,
    });
  } catch (err) {
    next(err);
  }
};

export const createFixedTurns = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authUser = req.user as any;
    if (authUser.role_id !== 'ADMIN') {
      return res.status(403).json({ message: 'Forbidden' });
    }

    const {
      email,
      field_id,
      days_of_week,
      start_time,
      valid_from,
      valid_until,
    } = req.body as {
      email?: string;
      field_id?: number;
      days_of_week?: number[];
      start_time?: string;
      valid_from?: string;
      valid_until?: string;
    };

    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail || !field_id || !Array.isArray(days_of_week) || days_of_week.length === 0 || !start_time || !valid_from || !valid_until) {
      return res.status(400).json({ message: 'email, field_id, days_of_week, start_time, valid_from and valid_until are required' });
    }

    if (!isValidTimeHHMM(start_time)) {
      return res.status(400).json({ message: 'start_time must be HH:mm' });
    }

    const uniqueDays = Array.from(new Set(days_of_week.map((day) => Number(day))));
    if (uniqueDays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) {
      return res.status(400).json({ message: 'days_of_week must contain values between 1 and 7' });
    }

    const startDate = parseDateOnlyUTC(valid_from);
    const endDate = parseDateOnlyUTC(valid_until);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      return res.status(400).json({ message: 'Invalid valid_from/valid_until range' });
    }

    const { userService, reservationService, timeSlotService } = (res.locals.services as ServiceLocator) as any;
    const targetUser = await userService.getByEmail(normalizedEmail);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    const createdReservations: any[] = [];
    const skipped: Array<{ date: string; reason: string }> = [];

    const dates = enumerateUtcDates(startDate, endDate);

    for (const date of dates) {
      const isoDay = getIsoDayOfWeekUTC(date);
      if (!uniqueDays.includes(isoDay)) continue;

      const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0));
      const dayEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0));

      const slots = await timeSlotService.getByFieldAndRange(field_id, dayStart.toISOString(), dayEnd.toISOString());
      const matchingSlot = slots.find((slot: any) => getUtcHHMM(slot.start_datetime) === start_time);

      const dateLabel = date.toISOString().slice(0, 10);

      if (!matchingSlot) {
        skipped.push({ date: dateLabel, reason: 'No timeslot found at selected hour' });
        continue;
      }

      if (matchingSlot.status !== 'OPEN') {
        skipped.push({ date: dateLabel, reason: 'Timeslot not available' });
        continue;
      }

      try {
        const created = await reservationService.create({
          user_id: targetUser.id,
          timeslot_id: matchingSlot.id,
          status: 'CONFIRMED',
        });
        createdReservations.push(created);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Failed to create reservation';
        skipped.push({ date: dateLabel, reason });
      }
    }

    return res.status(201).json({
      user: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
      },
      createdCount: createdReservations.length,
      skippedCount: skipped.length,
      createdReservations,
      skipped,
    });
  } catch (err) {
    next(err);
  }
};

export const createReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user as any;
    const { reservationService } = (res.locals.services as ServiceLocator) as any;
    const payload = Object.assign({}, req.body, { user_id: user.id });
    const created = await reservationService.create(payload);
    return res.status(201).json(created);
  } catch (err) {
    if (err instanceof Error) {
      const expectedMessages = [
        'TimeSlot not found',
        'TimeSlot not available',
        'Cannot reserve a past timeslot',
      ];
      if (expectedMessages.includes(err.message)) {
        return res.status(400).json({ message: err.message });
      }
    }
    next(err);
  }
};

export const getReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    const { reservationService } = (res.locals.services as ServiceLocator) as any;
    const item = await reservationService.getById(id);
    if (!item) return res.status(404).json({ message: 'Reservation not found' });
    return res.json(item);
  } catch (err) {
    next(err);
  }
};

export const updateReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    const user = req.user as any;
    const { reservationService } = (res.locals.services as ServiceLocator) as any;

    const existing = await reservationService.getById(id);
    if (!existing) return res.status(404).json({ message: 'Reservation not found' });

    const updates = { ...req.body } as any;
    if (updates.status === 'CANCELLED') {
      const canCancel = user.role_id === 'ADMIN' || existing.user_id === user.id;
      if (!canCancel) {
        return res.status(403).json({ message: 'Forbidden' });
      }

      updates.cancelled_by_user_id = user.id;
      updates.cancelled_at = new Date().toISOString();
    }

    const updated = await reservationService.update(id, updates);
    if (!updated) return res.status(404).json({ message: 'Reservation not found' });
    return res.json(updated);
  } catch (err) {
    next(err);
  }
};

export const deleteReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    const { reservationService } = (res.locals.services as ServiceLocator) as any;
    const deleted = await reservationService.delete(id);
    if (!deleted) return res.status(404).json({ message: 'Reservation not found' });
    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};
