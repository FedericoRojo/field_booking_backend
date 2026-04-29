import { ConversationContext, ConversationSlotOption } from './whatsappConversationTypes';

const DEFAULT_WHATSAPP_TIMEZONE = 'UTC';

export function normalizeText(input: string | undefined): string {
  return String(input || '').trim();
}

export function normalizeComparable(input: string | undefined): string {
  return normalizeText(input)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function parseNumericSelection(input: string): number | null {
  const match = normalizeText(input).match(/^(\d{1,3})$/);
  if (!match) return null;
  return Number(match[1]);
}

export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;

  if (!hours) {
    return `${minutes}m`;
  }

  if (!remaining) {
    return `${hours}h`;
  }

  return `${hours}h ${remaining}m`;
}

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

function formatPartsWithTimeZone(date: Date, timeZone: string): { year: string; month: string; day: string; hour: string; minute: string } {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(date);
  const getPart = (type: Intl.DateTimeFormatPartTypes): string => {
    const value = parts.find((part) => part.type === type)?.value;
    return value || '';
  };

  return {
    year: getPart('year'),
    month: getPart('month'),
    day: getPart('day'),
    hour: getPart('hour'),
    minute: getPart('minute'),
  };
}

function formatDateWithTimeZone(date: Date, timeZone: string): string {
  const parts = formatPartsWithTimeZone(date, timeZone);
  if (!parts.year || !parts.month || !parts.day) {
    return date.toISOString().slice(0, 10);
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatTimeUtc(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  const resolvedTimeZone = normalizeTimeZone(timeZone);
  const parts = formatPartsWithTimeZone(date, resolvedTimeZone);
  if (!parts.hour || !parts.minute) {
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
  }

  return `${parts.hour}:${parts.minute}`;
}

export function formatDateUtc(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  const resolvedTimeZone = normalizeTimeZone(timeZone);
  return formatDateWithTimeZone(date, resolvedTimeZone);
}

export function formatSlotLine(slot: ConversationSlotOption, index: number, timeZone?: string): string {
  return `${index + 1}. ${formatDateUtc(slot.startDatetime, timeZone)} ${formatTimeUtc(slot.startDatetime, timeZone)}-${formatTimeUtc(slot.endDatetime, timeZone)} | ${slot.fieldName}`;
}

export function parseDurationFromText(input: string): number | null {
  const normalized = normalizeText(input).toLowerCase().replace(',', '.');
  if (!normalized) return null;

  const hourMatch = normalized.match(/^(\d+(?:\.\d+)?)\s*(h|hs|hora|horas)$/);
  if (hourMatch) {
    const hours = Number(hourMatch[1]);
    if (!Number.isFinite(hours) || hours <= 0) return null;
    return Math.round(hours * 60);
  }

  const minuteMatch = normalized.match(/^(\d+)\s*(m|min|mins|minuto|minutos)$/);
  if (minuteMatch) {
    const minutes = Number(minuteMatch[1]);
    if (!Number.isFinite(minutes) || minutes <= 0) return null;
    return minutes;
  }

  const plainNumber = Number(normalized);
  if (!Number.isFinite(plainNumber) || plainNumber <= 0) return null;

  if (plainNumber <= 5) {
    return Math.round(plainNumber * 60);
  }

  return Math.round(plainNumber);
}

export function toConversationContext(input: Record<string, unknown> | null | undefined): ConversationContext {
  if (!input) {
    return {};
  }

  const slotOptions = Array.isArray(input.slotOptions)
    ? input.slotOptions
        .filter((item) => typeof item === 'object' && item !== null)
        .map((item) => item as ConversationSlotOption)
    : undefined;

  const selectedSlot = typeof input.selectedSlot === 'object' && input.selectedSlot !== null
    ? (input.selectedSlot as ConversationSlotOption)
    : undefined;

  return {
    ...input,
    slotOptions,
    selectedSlot,
  } as ConversationContext;
}

export function isAffirmative(input: string): boolean {
  const normalized = normalizeText(input).toLowerCase();
  return ['yes', 'y', 'si', 's', 'ok', 'confirm', 'confirmar'].includes(normalized);
}

export function isNegative(input: string): boolean {
  const normalized = normalizeText(input).toLowerCase();
  return ['no', 'n'].includes(normalized);
}

export function isResetCommand(input: string): boolean {
  const normalized = normalizeText(input).toLowerCase();
  return ['menu', 'menú', 'volver', 'inicio', 'empezar', 'reset', 'start over'].includes(normalized);
}
