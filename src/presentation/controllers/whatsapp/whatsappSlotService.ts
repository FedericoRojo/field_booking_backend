import { ConversationSlotOption } from './whatsappConversationTypes';

const MAX_SLOT_OPTIONS = 10;
const DEFAULT_WHATSAPP_TIMEZONE = 'UTC';

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function normalizeTimeZone(timeZone: string | undefined): string {
  const candidate = String(timeZone || '').trim();
  if (!candidate) {
    return DEFAULT_WHATSAPP_TIMEZONE;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_WHATSAPP_TIMEZONE;
  }
}

function getDateTimePartsInTimeZone(date: Date, timeZone: string): DateTimeParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(date);
  const readPart = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((part) => part.type === type)?.value;
    return Number(value || '0');
  };

  return {
    year: readPart('year'),
    month: readPart('month'),
    day: readPart('day'),
    hour: readPart('hour'),
    minute: readPart('minute'),
    second: readPart('second'),
  };
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = getDateTimePartsInTimeZone(date, timeZone);
  const utcEquivalent = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
  return utcEquivalent - date.getTime();
}

function zonedDateTimeToUtc(parts: DateTimeParts, timeZone: string): Date {
  const wallClockUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
  let estimate = wallClockUtc;

  for (let index = 0; index < 3; index += 1) {
    const offset = getTimeZoneOffsetMs(new Date(estimate), timeZone);
    const adjusted = wallClockUtc - offset;
    if (adjusted === estimate) {
      break;
    }
    estimate = adjusted;
  }

  return new Date(estimate);
}

function getStartOfLocalDayUtc(reference: Date, timeZone: string, daysFromReference: number): Date {
  const local = getDateTimePartsInTimeZone(reference, timeZone);
  const shiftedDate = new Date(Date.UTC(local.year, local.month - 1, local.day + daysFromReference, 0, 0, 0, 0));

  return zonedDateTimeToUtc(
    {
      year: shiftedDate.getUTCFullYear(),
      month: shiftedDate.getUTCMonth() + 1,
      day: shiftedDate.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    },
    timeZone,
  );
}

function getIsoDayOfWeekFromDate(date: Date, timeZone: string): number {
  const local = getDateTimePartsInTimeZone(date, timeZone);
  const day = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
  return day === 0 ? 7 : day;
}

function getTimeHHMMSS(date: Date, timeZone: string): string {
  const local = getDateTimePartsInTimeZone(date, timeZone);
  return `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}:${String(local.second).padStart(2, '0')}`;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function intervalsOverlap(startA: Date, endA: Date, startB: Date, endB: Date): boolean {
  return startA < endB && endA > startB;
}

export async function getFieldTypeOptions(services: any): Promise<Array<{ id: number; name: string }>> {
  const fieldTypes = await services.fieldTypeService.getAll();
  if (!Array.isArray(fieldTypes)) {
    return [];
  }

  return fieldTypes
    .map((fieldType: any) => ({ id: Number(fieldType.id), name: String(fieldType.name || '').trim() }))
    .filter((fieldType) => Number.isFinite(fieldType.id) && fieldType.id > 0 && fieldType.name);
}

export async function getDurationOptions(services: any, fieldTypeId: number): Promise<number[]> {
  const durationPrices = await services.fieldTypeDurationPriceService.getAll(fieldTypeId);
  if (!Array.isArray(durationPrices)) {
    return [];
  }

  const uniqueDurations = new Set<number>();
  for (const item of durationPrices) {
    const duration = Number((item as any)?.slot_duration_minutes);
    if (Number.isFinite(duration) && duration > 0) {
      uniqueDurations.add(duration);
    }
  }

  return Array.from(uniqueDurations).sort((left, right) => left - right);
}

export async function buildSlotOptions(
  services: any,
  fieldTypeId: number,
  durationMinutes: number,
  timeZone?: string,
): Promise<ConversationSlotOption[]> {
  const resolvedTimeZone = normalizeTimeZone(timeZone);
  const now = new Date();
  const rangeStart = now;
  const rangeEnd = getStartOfLocalDayUtc(now, resolvedTimeZone, 2);

  const [fields, availabilities] = await Promise.all([
    services.fieldService.getAll(),
    services.availabilityService.getAll(),
  ]);

  const typedFields = Array.isArray(fields)
    ? fields.filter((field: any) => Number(field?.field_type_id) === fieldTypeId)
    : [];

  if (!typedFields.length) {
    return [];
  }

  const fieldById = new Map<number, any>();
  for (const field of typedFields) {
    const fieldId = Number((field as any)?.id);
    if (Number.isFinite(fieldId)) {
      fieldById.set(fieldId, field);
    }
  }

  const fieldIds = Array.from(fieldById.keys());
  const horizonStartIso = rangeStart.toISOString();
  const horizonEndIso = rangeEnd.toISOString();

  const bookedEntries = await Promise.all(
    fieldIds.map(async (fieldId) => {
      const booked = await services.reservationService.getBookedIntervalsByFieldAndRange(fieldId, horizonStartIso, horizonEndIso);
      const intervals = Array.isArray(booked) ? booked : [];
      return [fieldId, intervals] as const;
    }),
  );

  const bookedByField = new Map<number, any[]>(bookedEntries);
  const durationMs = durationMinutes * 60 * 1000;

  const relevantAvailabilities = Array.isArray(availabilities)
    ? availabilities.filter((availability: any) => fieldById.has(Number(availability?.field_id)))
    : [];

  relevantAvailabilities.sort(
    (left: any, right: any) =>
      new Date(String(left?.start_datetime || '')).getTime() - new Date(String(right?.start_datetime || '')).getTime(),
  );

  const slots: ConversationSlotOption[] = [];

  for (const availability of relevantAvailabilities) {
    const fieldId = Number((availability as any)?.field_id);
    const field = fieldById.get(fieldId);
    if (!field) continue;

    const availabilityStart = new Date(String((availability as any)?.start_datetime || ''));
    const availabilityEnd = new Date(String((availability as any)?.end_datetime || ''));
    if (Number.isNaN(availabilityStart.getTime()) || Number.isNaN(availabilityEnd.getTime()) || availabilityEnd <= availabilityStart) {
      continue;
    }

    const windowStart = new Date(Math.max(availabilityStart.getTime(), rangeStart.getTime()));
    const windowEnd = new Date(Math.min(availabilityEnd.getTime(), rangeEnd.getTime()));
    if (windowEnd <= windowStart) {
      continue;
    }

    const bookedIntervals = bookedByField.get(fieldId) || [];
    let cursor = new Date(windowStart.getTime());

    while (cursor.getTime() + durationMs <= windowEnd.getTime()) {
      const slotStart = new Date(cursor.getTime());
      const slotEnd = new Date(cursor.getTime() + durationMs);

      const hasConflict = bookedIntervals.some((interval: any) => {
        const bookedStart = new Date(String(interval?.start_datetime || ''));
        const bookedEnd = new Date(String(interval?.end_datetime || ''));
        if (Number.isNaN(bookedStart.getTime()) || Number.isNaN(bookedEnd.getTime())) {
          return false;
        }
        return intervalsOverlap(slotStart, slotEnd, bookedStart, bookedEnd);
      });

      if (!hasConflict && slotStart > now) {
        slots.push({
          fieldId,
          fieldName: String((field as any)?.name || `Field ${fieldId}`),
          startDatetime: slotStart.toISOString(),
          endDatetime: slotEnd.toISOString(),
          durationMinutes,
        });

        if (slots.length >= MAX_SLOT_OPTIONS) {
          return slots;
        }
      }

      cursor = new Date(cursor.getTime() + durationMs);
    }
  }

  slots.sort(
    (left, right) =>
      new Date(left.startDatetime).getTime() - new Date(right.startDatetime).getTime() ||
      left.fieldName.localeCompare(right.fieldName),
  );

  return slots.slice(0, MAX_SLOT_OPTIONS);
}

export async function calculateFinalPriceForSlot(
  services: any,
  slot: ConversationSlotOption,
  timeZone?: string,
): Promise<number> {
  const resolvedTimeZone = normalizeTimeZone(timeZone);
  const field = await services.fieldService.getById(slot.fieldId);
  if (!field) {
    throw new Error('Field not found');
  }

  const durationPrices = await services.fieldTypeDurationPriceService.getAll(field.field_type_id);
  const durationPrice = (durationPrices as any[]).find(
    (item) => Number(item?.slot_duration_minutes) === slot.durationMinutes,
  );

  if (!durationPrice) {
    throw new Error('No price configured for selected duration');
  }

  const start = new Date(slot.startDatetime);
  const pricingRules = await services.pricingRuleService.getAll();
  const rulesForFieldType = (pricingRules as any[]).filter(
    (rule) => Number(rule?.field_type_id) === Number(field.field_type_id),
  );

  const isoDay = getIsoDayOfWeekFromDate(start, resolvedTimeZone);
  const hhmmss = getTimeHHMMSS(start, resolvedTimeZone);

  const applicableRule = rulesForFieldType.find(
    (rule) =>
      Number(rule?.day_of_week) === isoDay &&
      hhmmss >= String(rule?.start_time || '') &&
      hhmmss < String(rule?.end_time || ''),
  );

  const basePrice = Number(durationPrice.price_per_slot);
  const discountPercentage = Number(applicableRule?.discount_percentage || 0);
  const discounted = basePrice * (100 - discountPercentage) / 100;
  return Math.max(0, roundMoney(discounted));
}
