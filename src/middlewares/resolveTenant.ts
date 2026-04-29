import { RequestHandler } from 'express';

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;
const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function normalizeTenant(input: string): string {
  return input.trim().toLowerCase().replace(/-/g, '_');
}

function parseCsvSet(input: string | undefined): Set<string> {
  if (!input) return new Set();

  return new Set(
    input
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
}

function parseHostTenantMap(input: string | undefined): Map<string, string> {
  const pairs = input
    ? input
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];

  const map = new Map<string, string>();

  for (const pair of pairs) {
    const [rawHost, rawTenant] = pair.split('=').map((part) => part.trim().toLowerCase());
    if (!rawHost || !rawTenant) {
      throw new Error('Invalid TENANT_HOST_MAP format. Expected "host=tenant" pairs separated by commas.');
    }

    const tenant = normalizeTenant(rawTenant);
    if (!TENANT_NAME_REGEX.test(tenant)) {
      throw new Error(`Invalid tenant in TENANT_HOST_MAP: "${rawTenant}"`);
    }

    map.set(rawHost, tenant);
  }

  return map;
}

function normalizePhoneNumberId(input: string): string {
  return input.trim();
}

function parseWhatsappPhoneTenantMap(input: string | undefined): Map<string, string> {
  const pairs = input
    ? input
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];

  const map = new Map<string, string>();

  for (const pair of pairs) {
    const [rawPhoneNumberId, rawTenant] = pair.split('=').map((part) => part.trim());
    if (!rawPhoneNumberId || !rawTenant) {
      throw new Error('Invalid TENANT_WHATSAPP_PHONE_MAP format. Expected "phone_number_id=tenant" pairs separated by commas.');
    }

    const phoneNumberId = normalizePhoneNumberId(rawPhoneNumberId);
    if (!/^\d{3,32}$/.test(phoneNumberId)) {
      throw new Error(`Invalid WhatsApp phone_number_id in TENANT_WHATSAPP_PHONE_MAP: "${rawPhoneNumberId}"`);
    }

    const tenant = normalizeTenant(rawTenant);
    if (!TENANT_NAME_REGEX.test(tenant)) {
      throw new Error(`Invalid tenant in TENANT_WHATSAPP_PHONE_MAP: "${rawTenant}"`);
    }

    map.set(phoneNumberId, tenant);
  }

  return map;
}

function getWhatsappPhoneNumberId(req: Parameters<RequestHandler>[0]): string | null {
  const headerValue = req.headers['x-whatsapp-phone-number-id'];
  const headerPhoneId = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof headerPhoneId === 'string' && /^\d{3,32}$/.test(headerPhoneId.trim())) {
    return headerPhoneId.trim();
  }

  const body = req.body as any;
  if (typeof body?.phone_number_id === 'string' && /^\d{3,32}$/.test(body.phone_number_id.trim())) {
    return body.phone_number_id.trim();
  }

  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const candidate = String(change?.value?.metadata?.phone_number_id || '').trim();
      if (/^\d{3,32}$/.test(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

function shouldResolveTenantFromWhatsapp(req: Parameters<RequestHandler>[0]): boolean {
  if (whatsappPhoneTenantMap.size === 0) {
    return false;
  }

  const routePrefix = String(process.env.TENANT_WHATSAPP_ROUTE_PREFIX || '/whatsapp')
    .trim()
    .toLowerCase();
  const requestPath = String(req.path || req.originalUrl || '')
    .trim()
    .toLowerCase();

  if (!routePrefix) {
    return false;
  }

  return requestPath.startsWith(routePrefix);
}

function isLocalOrIpHost(host: string): boolean {
  return host === 'localhost' || host === '::1' || IPV4_REGEX.test(host);
}

function extractTenantFromHost(host: string): string | null {
  const defaultTenant = process.env.DEFAULT_TENANT
    ? normalizeTenant(process.env.DEFAULT_TENANT)
    : '';

  if (isLocalOrIpHost(host)) {
    return defaultTenant || null;
  }

  const [subdomain] = host.split('.');
  if (!subdomain) {
    return defaultTenant || null;
  }

  return normalizeTenant(subdomain);
}

const allowedHosts = parseCsvSet(process.env.TENANT_ALLOWED_HOSTS);
const hostTenantMap = parseHostTenantMap(process.env.TENANT_HOST_MAP);
const whatsappPhoneTenantMap = parseWhatsappPhoneTenantMap(process.env.TENANT_WHATSAPP_PHONE_MAP);
const allowedTenants = parseCsvSet(process.env.TENANT_ALLOWLIST).size
  ? new Set(
      Array.from(parseCsvSet(process.env.TENANT_ALLOWLIST)).map((tenant) => normalizeTenant(tenant)),
    )
  : new Set<string>();

export const resolveTenant: RequestHandler = (req, res, next) => {
  const host = String(req.hostname || '').trim().toLowerCase();

  if (!host) {
    res.status(400).json({ message: 'Missing hostname. Cannot resolve tenant.' });
    return;
  }

  if (allowedHosts.size > 0 && !allowedHosts.has(host)) {
    res.status(403).json({ message: 'Host is not allowed.' });
    return;
  }

  const whatsappPhoneNumberId = shouldResolveTenantFromWhatsapp(req)
    ? getWhatsappPhoneNumberId(req)
    : null;
  const tenantFromWhatsapp = whatsappPhoneNumberId
    ? whatsappPhoneTenantMap.get(whatsappPhoneNumberId) || null
    : null;

  const mappedTenant = hostTenantMap.get(host);
  const tenant = tenantFromWhatsapp || (hostTenantMap.size > 0
    ? mappedTenant || null
    : extractTenantFromHost(host));

  if (!tenant) {
    res.status(400).json({
      message: 'Tenant resolution failed. Configure TENANT_WHATSAPP_PHONE_MAP, TENANT_HOST_MAP or DEFAULT_TENANT.',
    });
    return;
  }

  if (!TENANT_NAME_REGEX.test(tenant)) {
    res.status(400).json({ message: 'Invalid tenant format.' });
    return;
  }

  if (allowedTenants.size > 0 && !allowedTenants.has(tenant)) {
    res.status(403).json({ message: 'Tenant is not allowed.' });
    return;
  }

  res.locals.tenant = tenant;
  if (whatsappPhoneNumberId) {
    res.locals.whatsappPhoneNumberId = whatsappPhoneNumberId;
    res.locals.tenantResolutionSource = 'whatsapp_phone_number';
  } else {
    res.locals.tenantResolutionSource = 'host';
  }
  next();
};