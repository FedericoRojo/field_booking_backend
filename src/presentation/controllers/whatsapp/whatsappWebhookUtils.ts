import { InboundWhatsAppMessage } from './whatsappConversationTypes';

const DEFAULT_SESSION_TTL_MINUTES = 30;
const DEFAULT_WHATSAPP_TIMEZONE = 'UTC';
export type WhatsAppOutboundMode = 'text' | 'interactive';
export type WhatsAppRolloutStage = 'parse-only' | 'dry-run' | 'booking-enabled';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isValidWebhookPayload(payload: unknown): payload is Record<string, unknown> {
  return isObject(payload);
}

export function getWebhookVerifyToken(): string {
  return String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
}

export function shouldLogWebhookProcessing(): boolean {
  return String(process.env.WHATSAPP_LOG_INBOUND || 'false').trim().toLowerCase() === 'true';
}

export function getOutboundMode(): WhatsAppOutboundMode {
  const mode = String(process.env.WHATSAPP_OUTBOUND_MODE || 'text').trim().toLowerCase();
  return mode === 'interactive' ? 'interactive' : 'text';
}

function normalizeRolloutStage(input: string | undefined): WhatsAppRolloutStage {
  const normalized = String(input || '').trim().toLowerCase().replace(/_/g, '-');
  if (normalized === 'parse-only' || normalized === 'dry-run' || normalized === 'booking-enabled') {
    return normalized;
  }
  return 'booking-enabled';
}

function normalizeTenant(input: string): string {
  return String(input || '').trim().toLowerCase();
}

function isValidIanaTimeZone(input: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: input }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function normalizeTimeZone(input: string | undefined): string {
  const candidate = String(input || '').trim();
  if (!candidate || !isValidIanaTimeZone(candidate)) {
    return DEFAULT_WHATSAPP_TIMEZONE;
  }
  return candidate;
}

function parseTenantRolloutMap(input: string | undefined): Map<string, WhatsAppRolloutStage> {
  const map = new Map<string, WhatsAppRolloutStage>();
  if (!input) {
    return map;
  }

  for (const pair of input.split(',').map((value) => value.trim()).filter(Boolean)) {
    const [rawTenant, rawStage] = pair.split('=').map((value) => value.trim());
    if (!rawTenant || !rawStage) {
      throw new Error('Invalid TENANT_WHATSAPP_ROLLOUT_MAP format. Expected "tenant=stage" pairs.');
    }

    const tenant = normalizeTenant(rawTenant);
    const stage = normalizeRolloutStage(rawStage);
    map.set(tenant, stage);
  }

  return map;
}

function parseTenantTimeZoneMap(input: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!input) {
    return map;
  }

  for (const pair of input.split(',').map((value) => value.trim()).filter(Boolean)) {
    const [rawTenant, rawTimeZone] = pair.split('=').map((value) => value.trim());
    if (!rawTenant || !rawTimeZone) {
      throw new Error('Invalid TENANT_WHATSAPP_TIMEZONE_MAP format. Expected "tenant=timezone" pairs.');
    }

    if (!isValidIanaTimeZone(rawTimeZone)) {
      throw new Error(`Invalid timezone in TENANT_WHATSAPP_TIMEZONE_MAP for tenant "${rawTenant}": "${rawTimeZone}"`);
    }

    const tenant = normalizeTenant(rawTenant);
    map.set(tenant, rawTimeZone);
  }

  return map;
}

export function getTenantRolloutStage(tenant: string): WhatsAppRolloutStage {
  const tenantRolloutStageMap = parseTenantRolloutMap(process.env.TENANT_WHATSAPP_ROLLOUT_MAP);
  const defaultRolloutStage = normalizeRolloutStage(process.env.WHATSAPP_ROLLOUT_STAGE || 'booking-enabled');
  const normalizedTenant = normalizeTenant(tenant);
  if (!normalizedTenant) {
    return defaultRolloutStage;
  }

  return tenantRolloutStageMap.get(normalizedTenant) || defaultRolloutStage;
}

export function getTenantTimeZone(tenant: string): string {
  const tenantTimeZoneMap = parseTenantTimeZoneMap(process.env.TENANT_WHATSAPP_TIMEZONE_MAP);
  const defaultTimeZone = normalizeTimeZone(process.env.WHATSAPP_DEFAULT_TIMEZONE);
  const normalizedTenant = normalizeTenant(tenant);

  if (!normalizedTenant) {
    return defaultTimeZone;
  }

  return tenantTimeZoneMap.get(normalizedTenant) || defaultTimeZone;
}

export function getSessionTtlMinutes(): number {
  const ttl = Number(process.env.WHATSAPP_SESSION_TTL_MINUTES || DEFAULT_SESSION_TTL_MINUTES);
  if (!Number.isFinite(ttl) || ttl <= 0) {
    return DEFAULT_SESSION_TTL_MINUTES;
  }
  return Math.floor(ttl);
}

export function buildSessionExpiryIso(ttlMinutes: number): string {
  return new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();
}

function extractConversationTextFromMessage(message: any): string | undefined {
  if (typeof message?.text?.body === 'string') {
    return message.text.body;
  }

  if (typeof message?.interactive?.button_reply?.id === 'string') {
    return message.interactive.button_reply.id;
  }

  if (typeof message?.interactive?.button_reply?.title === 'string') {
    return message.interactive.button_reply.title;
  }

  if (typeof message?.interactive?.list_reply?.id === 'string') {
    return message.interactive.list_reply.id;
  }

  if (typeof message?.interactive?.list_reply?.title === 'string') {
    return message.interactive.list_reply.title;
  }

  return undefined;
}

export function extractInboundMessages(payload: unknown): InboundWhatsAppMessage[] {
  if (!isObject(payload)) return [];

  const entries = Array.isArray((payload as any).entry) ? (payload as any).entry : [];
  const output: InboundWhatsAppMessage[] = [];

  for (const entry of entries) {
    const changes = Array.isArray((entry as any)?.changes) ? (entry as any).changes : [];
    for (const change of changes) {
      const metadata = (change as any)?.value?.metadata;
      const phoneNumberId = String(metadata?.phone_number_id || '').trim();

      const messages = Array.isArray((change as any)?.value?.messages)
        ? (change as any).value.messages
        : [];

      for (const message of messages) {
        const messageType = String(message?.type || '').trim();
        output.push({
          id: String(message?.id || '').trim(),
          from: String(message?.from || '').trim(),
          type: messageType,
          text: extractConversationTextFromMessage(message),
          phoneNumberId,
        });
      }
    }
  }

  return output;
}
