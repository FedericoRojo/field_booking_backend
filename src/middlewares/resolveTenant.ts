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
const allowedTenants = parseCsvSet(process.env.TENANT_ALLOWLIST).size
  ? new Set(
      Array.from(parseCsvSet(process.env.TENANT_ALLOWLIST)).map((tenant) => normalizeTenant(tenant)),
    )
  : new Set<string>();

export const resolveTenant: RequestHandler = (req, res, next) => {
  // Prefer the Origin header so tenant is resolved from the *frontend* hostname.
  // This is necessary when all clients share one backend URL (e.g. on Render):
  // the Host header would always be the backend's own domain, which is useless
  // for multi-tenant resolution. The Origin header contains the frontend URL,
  // which is unique per tenant (e.g. client1.vercel.app, client2.vercel.app).
  // Falls back to req.hostname for requests without an Origin (webhooks, health
  // checks, direct API calls) so those paths continue to work unchanged.
  let host = '';

  const originHeader = req.headers.origin;
  if (originHeader) {
    try {
      host = new URL(originHeader).hostname.trim().toLowerCase();
    } catch {
      // Malformed Origin — fall through to req.hostname
    }
  }

  if (!host) {
    host = String(req.hostname || '').trim().toLowerCase();
  }

  if (!host) {
    res.status(400).json({ message: 'Missing hostname. Cannot resolve tenant.' });
    return;
  }

  if (allowedHosts.size > 0 && !allowedHosts.has(host)) {
    res.status(403).json({ message: 'Host is not allowed.' });
    return;
  }

  const mappedTenant = hostTenantMap.get(host);
  const tenant = hostTenantMap.size > 0
    ? mappedTenant || null
    : extractTenantFromHost(host);

  if (!tenant) {
    res.status(400).json({
      message: 'Tenant resolution failed. Configure TENANT_HOST_MAP or DEFAULT_TENANT.',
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
  res.locals.tenantResolutionSource = 'origin';
  next();
};