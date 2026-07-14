import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';
import { PaymentMethodId, ReservationStatusEnum, PaymentStatusEnum, ReservationSourceEnum, PaymentTypeEnum } from '../../domain/models/models';
import { computePaymentSummary } from '../../utils/paymentSummaryUtils';
import { computeFinalPriceFromBase, PricingRuleLike } from '../../utils/pricingUtils';
import { createDepositPayment, calculateDepositAmount, calculateRemainingBalance } from '../../utils/depositUtils';
import { reconcileIfExpired } from '../../utils/reconciliation';

/** Domain errors thrown by the service layer that map to HTTP 400. */
const RESERVATION_DOMAIN_ERRORS = new Set([
  'Field not found',
  'Interval not available',
  'Invalid interval range',
  'Requested interval is outside availability windows',
  'Cannot reserve a past interval',
  'No price configured for selected duration',
  'El número de teléfono debe contener entre 8 y 20 dígitos numéricos'
]);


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
    const status = req.query.status as string | undefined;
    const result = await reservationService.getAllByUserPaginated(user.id, page, limit, status);

    // Fetch all payments for the current page in a single query (avoid N+1).
    const { paymentService, reservationService: resService } = (res.locals.services as ServiceLocator) as any;
    const reservationIds = (result.data as any[]).map((r: any) => r.id);
    const allPayments = await paymentService.paymentRepo.getPaymentsByReservationIds(reservationIds);

    // Lazy reconciliation: reconcile any PROCESSING payments with expired TTL
    const reconciledPayments: any[] = [];
    for (const p of allPayments as any[]) {
      reconciledPayments.push(await reconcileIfExpired(p, paymentService, resService));
    }

    const paymentsByReservation = new Map<number, any[]>();
    for (const p of reconciledPayments) {
      const bucket = paymentsByReservation.get(p.reservation_id) || [];
      bucket.push(p);
      paymentsByReservation.set(p.reservation_id, bucket);
    }

    // Re-fetch reservations that may have been updated by reconciliation
    const updatedResult = await reservationService.getAllByUserPaginated(user.id, page, limit, status);

    const dataWithSummary = (updatedResult.data as any[]).map((r: any) => ({
      ...r,
      payment_summary: computePaymentSummary(
        paymentsByReservation.get(r.id) || [],
        r.final_price,
      ),
    }));
    return res.json({ ...updatedResult, data: dataWithSummary });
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

// createDepositPayment is now imported from '../../utils/depositUtils'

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

    const { reservationService, fieldService, fieldTypeDurationPriceService, pricingRuleService, paymentService, tenantPaymentConfigService, tenantBusinessConfigService } = (res.locals.services as ServiceLocator) as any;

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
      source: ReservationSourceEnum.WEB
    });

    const preferenceUrl = await createDepositPayment(created.id, finalPrice, user.email, paymentService, tenantBusinessConfigService);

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
      tenantBusinessConfigService
    } = (res.locals.services as ServiceLocator) as any;

    const finalPrice = await calculateReservationFinalPrice(field_id, start.toISOString(), end.toISOString(), {
      fieldService,
      fieldTypeDurationPriceService,
      pricingRuleService,
    });

    const paymentConfig = await tenantBusinessConfigService.getConfig();
    if (paymentConfig?.deposit_percentage === undefined || paymentConfig?.deposit_percentage === null) {
      throw new Error("Deposit Percentage no defined");
    }
    const depositPercentage = Number(paymentConfig.deposit_percentage);

    const downPaymentAmount = calculateDepositAmount(finalPrice, depositPercentage);
    const remainingAmount = calculateRemainingBalance(finalPrice, downPaymentAmount);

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
          external_reference: '',
          type: PaymentTypeEnum.DEPOSIT
        },
        {
          amount: remainingAmount,
          method_id: PaymentMethodId.CASH,
          status: PaymentStatusEnum.PENDING,
          paid_at: null,
          external_reference: '',
          type: PaymentTypeEnum.REMAINING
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
      tenantBusinessConfigService
    } = (res.locals.services as ServiceLocator) as any;

    const paymentConfig = await tenantBusinessConfigService.getConfig();
    if (paymentConfig?.deposit_percentage === undefined || paymentConfig?.deposit_percentage === null) {
      throw new Error("Deposit Percentage no defined");
    }
    const depositPercentage = Number(paymentConfig.deposit_percentage);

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

      const downPaymentAmount = calculateDepositAmount(finalPrice, depositPercentage);
      const remainingAmount = calculateRemainingBalance(finalPrice, downPaymentAmount);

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
            external_reference: '',
            type: PaymentTypeEnum.DEPOSIT
          },
          {
            amount: remainingAmount,
            method_id: PaymentMethodId.CASH,
            status: PaymentStatusEnum.PENDING,
            paid_at: null,
            external_reference: '',
            type: PaymentTypeEnum.REMAINING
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
      await paymentService.paymentRepo.cancelPendingAndProcessingPaymentsForReservations(cancelledIds);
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
        if (payment.status === PaymentStatusEnum.PENDING || payment.status === PaymentStatusEnum.PROCESSING) {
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
      return res.status(410).json({ message: 'Esta reserva ya no está disponible. Creá una nueva reserva.' });
    }

    const payments = await paymentService.paymentRepo.getPaymentsByReservationId(id);
    const depositPayment = payments.find(
      (p: any) => p.status === PaymentStatusEnum.PENDING || p.status === PaymentStatusEnum.PROCESSING,
    );

    if (!depositPayment) {
      return res.status(404).json({ message: 'No hay un pago pendiente para esta reserva.' });
    }


    if (depositPayment.status === PaymentStatusEnum.PROCESSING) {
      const responseSent = await handleProcessingPaymentRetry(
        depositPayment,
        paymentService,
        reservationService,
        res,
      );
      if (responseSent) return;
    } else if (depositPayment.status === PaymentStatusEnum.PENDING) {
      // Payment is in PENDING (or was not handled by processing flow) — generate a new preference and transition to PROCESSING
      await handlePendingPaymentRetry(
        reservation,
        depositPayment,
        user,
        paymentService,
        res,
      );
    }
  } catch (err) {
    next(err);
  }
};

/**
 * Helper function to handle payment retry when the payment is in PROCESSING status.
 * If the TTL is still active, returns the existing preference.
 * If the TTL has expired, reconciles with MercadoPago and returns whether a response was sent.
 */
async function handleProcessingPaymentRetry(
  depositPayment: any,
  paymentService: any,
  reservationService: any,
  res: Response,
): Promise<boolean> {
  const PROCESSING_TTL_MS = 20 * 60 * 1000;
  const processingAge = Date.now() - new Date(depositPayment.processing_started_at).getTime();

  if (processingAge < PROCESSING_TTL_MS) {
    // TTL still active — return existing preference URL (idempotency)
    res.json({ preferenceUrl: depositPayment.mp_init_point });
    return true;
  }

  // TTL expired — reconcile with MercadoPago
  const reconciled = await reconcileIfExpired(depositPayment, paymentService, reservationService);

  if (reconciled.status === PaymentStatusEnum.PAID) {
    res.json({ message: 'El pago ya fue completado.' });
    return true;
  }

  if (reconciled.status === PaymentStatusEnum.CANCELLED || reconciled.status === PaymentStatusEnum.FAILED) {
    // Reservation was cancelled during reconciliation
    res.status(409).json({ message: 'La reserva fue cancelada por inactividad. Creá una nueva reserva.' });
    return true;
  }

  // If reconciliation extended the TTL (MP pending/in_process), return existing URL
  if (reconciled.status === PaymentStatusEnum.PROCESSING) {
    res.json({ preferenceUrl: reconciled.mp_init_point });
    return true;
  }

  return false;
}

/**
 * Helper function to handle payment retry when the payment is in PENDING status.
 * Generates a new MercadoPago payment preference and transitions the payment to PROCESSING.
 */
async function handlePendingPaymentRetry(
  reservation: any,
  depositPayment: any,
  user: any,
  paymentService: any,
  res: Response,
): Promise<void> {
  const preferenceResult = await paymentService.paymentProvider.createPaymentPreference({
    items: [{
      title: `Deposit for reservation #${reservation.id}`,
      unit_price: Number(depositPayment.amount),
      quantity: 1,
    }],
    external_reference: depositPayment.id.toString(),
    payer_email: user.email,
  });

  // Atomic transition: only succeeds if the payment is still PENDING.
  // Prevents double preference creation when two retryPayment() calls race.
  const claimed = await paymentService.paymentRepo.claimPendingPaymentForProcessing(
    depositPayment.id,
    new Date().toISOString(),
    preferenceResult.preference_id,
    preferenceResult.init_point,
  );

  if (!claimed) {
    // Another concurrent call already claimed this payment — return the preference URL
    // from the winner (re-read the payment to get its init_point).
    const currentPayment = await paymentService.paymentRepo.getPaymentById(depositPayment.id);
    res.json({ preferenceUrl: currentPayment?.mp_init_point || preferenceResult.init_point });
    return;
  }

  res.json({ preferenceUrl: preferenceResult.init_point });
}
