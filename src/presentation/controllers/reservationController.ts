import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentMethodId, ReservationStatusEnum, PaymentStatusEnum, ReservationSourceEnum } from '../../domain/models/models';

type PricingRuleLike = {
  field_type_id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  discount_percentage: number;
};

/** Domain errors thrown by the service layer that map to HTTP 400. */
const RESERVATION_DOMAIN_ERRORS = new Set([
  'Field not found',
  'Interval not available',
  'Invalid interval range',
  'Requested interval is outside availability windows',
  'Cannot reserve a past interval',
  'No price configured for selected duration',
]);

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

function combineDateAndTimeUTC(date: Date, hhmm: string): Date {
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hh, mm, 0, 0));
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

function getIsoDayOfWeekFromDate(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

function getUtcTimeHHMMSS(date: Date): string {
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}:${String(date.getUTCSeconds()).padStart(2, '0')}`;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toValidTimestampOrZero(value: unknown): number {
  const timestamp = new Date(String(value ?? '')).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function toNumberOrZero(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function isRowMoreRecent(candidate: any, current: any): boolean {
  const candidateCreatedAt = toValidTimestampOrZero(candidate?.reservation_created_at);
  const currentCreatedAt = toValidTimestampOrZero(current?.reservation_created_at);

  if (candidateCreatedAt !== currentCreatedAt) {
    return candidateCreatedAt > currentCreatedAt;
  }

  return toNumberOrZero(candidate?.reservation_id) > toNumberOrZero(current?.reservation_id);
}

function computeFinalPriceFromBase(basePrice: number, startDatetime: Date, pricingRules: PricingRuleLike[]): number {
  const isoDay = getIsoDayOfWeekFromDate(startDatetime);
  const hhmmss = getUtcTimeHHMMSS(startDatetime);

  const applicableRule = pricingRules.find(
    (rule) =>
      Number(rule.day_of_week) === isoDay &&
      hhmmss >= rule.start_time &&
      hhmmss < rule.end_time,
  );

  const discountPercentage = Number(applicableRule?.discount_percentage ?? 0);
  const discounted = basePrice * (100 - discountPercentage) / 100;
  return Math.max(0, roundMoney(discounted));
}

async function calculateReservationFinalPrice(
  fieldId: number,
  startDatetimeIso: string,
  endDatetimeIso: string,
  services: {
    fieldService: any;
    fieldTypeDurationPriceService: any;
    pricingRuleService: any;
  },
): Promise<number> {
  const start = new Date(startDatetimeIso);
  const end = new Date(endDatetimeIso);
  const durationMinutes = (end.getTime() - start.getTime()) / 60000;

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error('Invalid interval range');
  }

  const field = await services.fieldService.getById(fieldId);
  if (!field) {
    throw new Error('Field not found');
  }

  const durationPrices = await services.fieldTypeDurationPriceService.getAll(field.field_type_id);
  const priceForDuration = (durationPrices as any[]).find(
    (item) => Number(item.slot_duration_minutes) === durationMinutes,
  );

  if (!priceForDuration) {
    throw new Error('No price configured for selected duration');
  }

  const pricingRules = await services.pricingRuleService.getAll();
  const pricingRulesForFieldType = (pricingRules as PricingRuleLike[]).filter(
    (rule) => Number(rule.field_type_id) === field.field_type_id,
  );

  return computeFinalPriceFromBase(Number(priceForDuration.price_per_slot), start, pricingRulesForFieldType);
}

export const listReservations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user as any;
    const { reservationService } = (res.locals.services as ServiceLocator) as any;

    if (user.role_id === 'ADMIN') {
      const items = await reservationService.getAll();
      return res.json(items);
    }

    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string, 10) || 5));
    const result = await reservationService.getAllByUserPaginated(user.id, page, limit);
    return res.json(result);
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

    const { reservationService, fieldService, availabilityService } = (res.locals.services as ServiceLocator) as any;
    const [rows, fields, availabilities] = await Promise.all([
      reservationService.getAdminSchedule(start.toISOString(), end.toISOString()),
      fieldService.getAll(),
      availabilityService.getAll(),
    ]);

    const reservationsByField = new Map<number, any[]>();
    for (const row of rows as any[]) {
      const bucket = reservationsByField.get(row.field_id) || [];
      bucket.push(row);
      reservationsByField.set(row.field_id, bucket);
    }

    let generatedOpenId = -1;
    const timeSlots: any[] = [];

    const sortedAvailabilities = [...(availabilities as any[])].sort(
      (left, right) =>
        new Date(left.start_datetime).getTime() - new Date(right.start_datetime).getTime() ||
        left.field_id - right.field_id ||
        left.id - right.id,
    );

    for (const availability of sortedAvailabilities) {
      const availabilityStart = new Date(availability.start_datetime);
      const availabilityEnd = new Date(availability.end_datetime);
      const windowStart = new Date(Math.max(availabilityStart.getTime(), start.getTime()));
      const windowEnd = new Date(Math.min(availabilityEnd.getTime(), end.getTime()));

      if (windowEnd <= windowStart) continue;

      const fieldReservationRows = (reservationsByField.get(availability.field_id) || [])
        .filter((row) => {
          if (row.reservation_status === 'CANCELLED') return false;
          const rowStart = new Date(row.slot_start_datetime);
          const rowEnd = new Date(row.slot_end_datetime);
          return !(rowEnd <= windowStart || rowStart >= windowEnd);
        });

      // Keep only the latest reservation for each exact interval.
      const latestByInterval = new Map<string, any>();
      for (const row of fieldReservationRows) {
        const intervalKey = `${row.slot_start_datetime}|${row.slot_end_datetime}`;
        const current = latestByInterval.get(intervalKey);
        if (!current || isRowMoreRecent(row, current)) {
          latestByInterval.set(intervalKey, row);
        }
      }

      const fieldReservations = Array.from(latestByInterval.values())
        .sort(
          (left, right) =>
            new Date(left.slot_start_datetime).getTime() - new Date(right.slot_start_datetime).getTime() ||
            new Date(left.slot_end_datetime).getTime() - new Date(right.slot_end_datetime).getTime(),
        );

      let cursor = windowStart;

      for (const row of fieldReservations) {
        const rowStart = new Date(row.slot_start_datetime);
        const rowEnd = new Date(row.slot_end_datetime);
        const reservationStart = new Date(Math.max(rowStart.getTime(), windowStart.getTime()));
        const reservationEnd = new Date(Math.min(rowEnd.getTime(), windowEnd.getTime()));

        if (reservationEnd <= reservationStart) continue;

        if (reservationStart > cursor) {
          timeSlots.push({
            id: generatedOpenId--,
            availability_id: availability.id,
            start_datetime: cursor.toISOString(),
            end_datetime: reservationStart.toISOString(),
            fieldId: availability.field_id,
          });
        }

        timeSlots.push({
          id: row.reservation_id,
          availability_id: row.availability_id ?? availability.id,
          start_datetime: reservationStart.toISOString(),
          end_datetime: reservationEnd.toISOString(),
          fieldId: availability.field_id,
          reservation: {
            id: row.reservation_id,
            user_id: row.reservation_user_id,
            field_id: row.field_id,
            start_datetime: row.slot_start_datetime,
            end_datetime: row.slot_end_datetime,
            final_price: row.reservation_final_price,
            status: row.reservation_status,
            source: row.reservation_source,
            created_at: row.reservation_created_at,
            user: {
              id: row.reservation_user_id,
              name: row.user_name,
              phone: row.user_phone,
              email: row.user_email,
            },
          },
        });

        if (reservationEnd > cursor) {
          cursor = reservationEnd;
        }
      }

      if (cursor < windowEnd) {
        timeSlots.push({
          id: generatedOpenId--,
          availability_id: availability.id,
          start_datetime: cursor.toISOString(),
          end_datetime: windowEnd.toISOString(),
          fieldId: availability.field_id,
        });
      }
    }

    timeSlots.sort(
      (left, right) =>
        new Date(left.start_datetime).getTime() - new Date(right.start_datetime).getTime() ||
        left.fieldId - right.fieldId,
    );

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

    const {
      userService,
      reservationService,
      fieldService,
      fieldTypeService,
      fieldTypeDurationPriceService,
      pricingRuleService,
    } = (res.locals.services as ServiceLocator) as any;
    const targetUser = await userService.getByEmail(normalizedEmail);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    const field = await fieldService.getById(field_id);
    if (!field) {
      return res.status(404).json({ message: 'Field not found' });
    }

    const fieldType = await fieldTypeService.getById(field.field_type_id);
    if (!fieldType) {
      return res.status(404).json({ message: 'Field type not found' });
    }

    const durationPrices = await fieldTypeDurationPriceService.getAll(field.field_type_id);
    if (!durationPrices || durationPrices.length === 0) {
      return res.status(400).json({ message: 'No duration prices configured for field type' });
    }

    const baseDurationMinutes = durationPrices
      .map((item: any) => Number(item.slot_duration_minutes))
      .filter((value: number) => Number.isFinite(value) && value > 0)
      .sort((left: number, right: number) => left - right)[0];

    if (!baseDurationMinutes) {
      return res.status(400).json({ message: 'Invalid duration prices configured for field type' });
    }

    const baseDurationPrice = durationPrices.find(
      (item: any) => Number(item.slot_duration_minutes) === baseDurationMinutes,
    );
    if (!baseDurationPrice) {
      return res.status(400).json({ message: 'No price configured for selected duration' });
    }

    const pricingRules = (await pricingRuleService.getAll()) as PricingRuleLike[];
    const pricingRulesForFieldType = pricingRules.filter(
      (rule) => Number(rule.field_type_id) === field.field_type_id,
    );

    const durationMs = baseDurationMinutes * 60 * 1000;

    const createdReservations: any[] = [];
    const skipped: Array<{ date: string; reason: string }> = [];

    const dates = enumerateUtcDates(startDate, endDate);

    for (const date of dates) {
      const isoDay = getIsoDayOfWeekUTC(date);
      if (!uniqueDays.includes(isoDay)) continue;

      const dateLabel = date.toISOString().slice(0, 10);

      const startDatetime = combineDateAndTimeUTC(date, start_time);
      const endDatetime = new Date(startDatetime.getTime() + durationMs);
      const finalPrice = computeFinalPriceFromBase(
        Number(baseDurationPrice.price_per_slot),
        startDatetime,
        pricingRulesForFieldType,
      );

      try {
        const created = await reservationService.create({
          user_id: targetUser.id,
          field_id,
          start_datetime: startDatetime.toISOString(),
          end_datetime: endDatetime.toISOString(),
          final_price: finalPrice,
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

/**
 * Creates a deposit payment record and returns the MercadoPago preference URL.
 * Returns `undefined` when the reservation is free (finalPrice === 0).
 */
async function createDepositPayment(
  reservationId: number,
  finalPrice: number,
  payerEmail: string,
  paymentService: any,
  tenantPaymentConfigService: any,
): Promise<string | undefined> {
  if (finalPrice <= 0) return undefined;

  if (!paymentService.paymentProvider) {
    throw new Error('Online payments are not configured for this tenant');
  }

  const config = await tenantPaymentConfigService.getConfig();
  const depositPercentage = config?.deposit_percentage ? Number(config.deposit_percentage) : 50;
  const depositAmount = roundMoney(finalPrice * (depositPercentage / 100));

  const paymentRecord = await paymentService.paymentRepo.createPayment({
    reservation_id: reservationId,
    amount: depositAmount,
    paid_at: null,
    method_id: PaymentMethodId.ONLINE,
    status: PaymentStatusEnum.PENDING,
    external_reference: '',
  });

  return paymentService.paymentProvider.createPaymentPreference({
    items: [{
      title: `Deposit for reservation #${reservationId}`,
      unit_price: depositAmount,
      quantity: 1,
    }],
    external_reference: paymentRecord.id.toString(),
    payer_email: payerEmail,
  });
}

export const createReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user as any;
    const { field_id, start_datetime, end_datetime } = req.body as {
      field_id?: number;
      start_datetime?: string;
      end_datetime?: string;
    };

    if (!field_id || !start_datetime || !end_datetime) {
      return res.status(400).json({ message: 'field_id, start_datetime and end_datetime are required' });
    }

    const start = new Date(start_datetime);
    const end = new Date(end_datetime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ message: 'Invalid interval range' });
    }

    const { reservationService, fieldService, fieldTypeDurationPriceService, pricingRuleService, paymentService, tenantPaymentConfigService } = (res.locals.services as ServiceLocator) as any;

    if (!paymentService.paymentProvider) {
      return res.status(503).json({ message: 'Online payments are not configured for this tenant' });
    }

    const finalPrice = await calculateReservationFinalPrice(field_id, start.toISOString(), end.toISOString(), {
      fieldService,
      fieldTypeDurationPriceService,
      pricingRuleService,
    });

    const created = await reservationService.create({
      user_id: user.id,
      field_id,
      start_datetime: start.toISOString(),
      end_datetime: end.toISOString(),
      final_price: finalPrice,
      status: ReservationStatusEnum.PENDING,
    });

    const preferenceUrl = await createDepositPayment(created.id, finalPrice, user.email, paymentService, tenantPaymentConfigService);

    return res.status(201).json({ ...created, preferenceUrl });
  } catch (err) {
    if (err instanceof Error && RESERVATION_DOMAIN_ERRORS.has(err.message)) {
      return res.status(400).json({ message: err.message });
    }
    next(err);
  }
};

export const createAdminReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { field_id, start_datetime, end_datetime, guest_name, guest_phone } = req.body as {
      field_id?: number;
      start_datetime?: string;
      end_datetime?: string;
      guest_name?: string;
      guest_phone?: string;
    };

    if (!field_id || !start_datetime || !end_datetime || !guest_name || !guest_phone) {
      return res.status(400).json({ message: 'field_id, start_datetime, end_datetime, guest_name and guest_phone are required' });
    }

    const start = new Date(start_datetime);
    const end = new Date(end_datetime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ message: 'Invalid interval range' });
    }

    const { 
      reservationService, 
      fieldService, 
      fieldTypeDurationPriceService, 
      pricingRuleService, 
      tenantPaymentConfigService
    } = (res.locals.services as ServiceLocator) as any;

    const finalPrice = await calculateReservationFinalPrice(field_id, start.toISOString(), end.toISOString(), {
      fieldService,
      fieldTypeDurationPriceService,
      pricingRuleService,
    });

    const paymentConfig = await tenantPaymentConfigService.getConfig();
    const depositPercentage = paymentConfig?.deposit_percentage ? Number(paymentConfig.deposit_percentage) : 50; 
    
    const downPaymentAmount = roundMoney((finalPrice * depositPercentage) / 100);
    const remainingAmount = roundMoney(finalPrice - downPaymentAmount);

    const createdReservation = await reservationService.createAdminManualReservationTransaction({
      reservation: {
        user_id: null,
        field_id,
        start_datetime: start.toISOString(),
        end_datetime: end.toISOString(),
        final_price: finalPrice,
        status: ReservationStatusEnum.CONFIRMED,
        source: ReservationSourceEnum.MANUAL
      },
      guestData: {
        name: guest_name,
        phone: guest_phone
      },
      payments: [
        {
          amount: downPaymentAmount,
          method_id: PaymentMethodId.CASH,
          status: PaymentStatusEnum.PENDING,
          paid_at: null,
          external_reference: ''
        },
        {
          amount: remainingAmount,
          method_id: PaymentMethodId.CASH,
          status: PaymentStatusEnum.PENDING,
          paid_at: null,
          external_reference: ''
        }
      ]
    });

    return res.status(201).json(createdReservation);
  } catch (err) {
    if (err instanceof Error && RESERVATION_DOMAIN_ERRORS.has(err.message)) {
      return res.status(400).json({ message: err.message });
    }
    next(err);
  }
};

export const createFixedAdminReservation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { field_id, start_datetime, end_datetime, guest_name, guest_phone, weeks } = req.body as {
      field_id?: number;
      start_datetime?: string;
      end_datetime?: string;
      guest_name?: string;
      guest_phone?: string;
      weeks?: number;
    };

    if (!field_id || !start_datetime || !end_datetime || !guest_name || !guest_phone || !weeks) {
      return res.status(400).json({ message: 'field_id, start_datetime, end_datetime, guest_name, guest_phone and weeks are required' });
    }

    if (weeks < 1 || weeks > 4) {
      return res.status(400).json({ message: 'weeks must be between 1 and 4' });
    }

    const { 
      reservationService, 
      fieldService, 
      fieldTypeDurationPriceService, 
      pricingRuleService, 
      tenantPaymentConfigService
    } = (res.locals.services as ServiceLocator) as any;

    const paymentConfig = await tenantPaymentConfigService.getConfig();
    const depositPercentage = paymentConfig?.deposit_percentage ? Number(paymentConfig.deposit_percentage) : 50; 

    const payloads: any[] = [];
    
    // Generate dates for each week
    for (let i = 0; i < weeks; i++) {
      const start = new Date(start_datetime);
      start.setUTCDate(start.getUTCDate() + (i * 7));
      const end = new Date(end_datetime);
      end.setUTCDate(end.getUTCDate() + (i * 7));

      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        return res.status(400).json({ message: 'Invalid interval range' });
      }

      const finalPrice = await calculateReservationFinalPrice(field_id, start.toISOString(), end.toISOString(), {
        fieldService,
        fieldTypeDurationPriceService,
        pricingRuleService,
      });

      const downPaymentAmount = roundMoney((finalPrice * depositPercentage) / 100);
      const remainingAmount = roundMoney(finalPrice - downPaymentAmount);

      payloads.push({
        reservation: {
          user_id: null,
          field_id,
          start_datetime: start.toISOString(),
          end_datetime: end.toISOString(),
          final_price: finalPrice,
          status: ReservationStatusEnum.CONFIRMED,
          source: ReservationSourceEnum.MANUAL
        },
        guestData: {
          name: guest_name,
          phone: guest_phone
        },
        payments: [
          {
            amount: downPaymentAmount,
            method_id: PaymentMethodId.CASH,
            status: PaymentStatusEnum.PENDING,
            paid_at: null,
            external_reference: ''
          },
          {
            amount: remainingAmount,
            method_id: PaymentMethodId.CASH,
            status: PaymentStatusEnum.PENDING,
            paid_at: null,
            external_reference: ''
          }
        ]
      });
    }

    const createdReservations = await reservationService.createBulkAdminManualReservationsTransaction(payloads);

    return res.status(201).json(createdReservations);
  } catch (err) {
    if (err instanceof Error) {
      if (RESERVATION_DOMAIN_ERRORS.has(err.message) || err.message.includes('Interval not available') || err.message.includes('outside availability windows')) {
        return res.status(400).json({ message: err.message });
      }
    }
    next(err);
  }
};

export const getBookedIntervalsByFieldAndRange = async (req: Request, res: Response, next: NextFunction) => {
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

    const { reservationService, paymentService } = (res.locals.services as ServiceLocator) as any;

    // Clean up stale PENDING reservations before returning availability
    const timeoutMinutes = Number(process.env.PENDING_RESERVATION_TIMEOUT_MINUTES) || 15;
    const cancelledIds = await reservationService.cancelStalePendingReservations(timeoutMinutes);
    if (cancelledIds && cancelledIds.length > 0) {
      console.log(`Cleaned up stale PENDING reservations: ${cancelledIds.join(', ')}`);
      await paymentService.paymentRepo.failPendingPaymentsForReservations(cancelledIds);
    }

    const items = await reservationService.getBookedIntervalsByFieldAndRange(
      fieldId,
      start.toISOString(),
      end.toISOString(),
    );

    return res.json(items);
  } catch (err) {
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

    if (updates.status === 'CANCELLED' || updates.status === 'NO_SHOW') {
      const { paymentService } = (res.locals.services as ServiceLocator) as any;
      const payments = await paymentService.paymentRepo.getPaymentsByReservationId(id);
      
      for (const payment of payments) {
        if (payment.status === PaymentStatusEnum.PENDING) {
          await paymentService.paymentRepo.updatePaymentStatus(
            payment.id,
            PaymentStatusEnum.CANCELLED,
            null
          );
        }
      }
    }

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

export const retryPayment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    const user = req.user as any;
    const { reservationService, paymentService } = (res.locals.services as ServiceLocator) as any;

    if (!paymentService.paymentProvider) {
      return res.status(503).json({ message: 'Online payments are not configured for this tenant' });
    }

    const reservation = await reservationService.getById(id);
    if (!reservation) {
      return res.status(404).json({ message: 'Reservation not found' });
    }

    if (reservation.user_id !== user.id) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    if (reservation.status !== ReservationStatusEnum.PENDING) {
      return res.status(400).json({ message: 'Only PENDING reservations can have payments retried' });
    }

    const payments = await paymentService.paymentRepo.getPaymentsByReservationId(id);
    const pendingPayment = payments.find((p: any) => p.status === PaymentStatusEnum.PENDING);

    if (!pendingPayment) {
      return res.status(404).json({ message: 'No pending payment record found for this reservation' });
    }

    const preferenceUrl = await paymentService.paymentProvider.createPaymentPreference({
      items: [{
        title: `Deposit for reservation #${reservation.id}`,
        unit_price: Number(pendingPayment.amount),
        quantity: 1,
      }],
      external_reference: pendingPayment.id.toString(),
      payer_email: user.email,
    });

    return res.json({ preferenceUrl });
  } catch (err) {
    next(err);
  }
};
