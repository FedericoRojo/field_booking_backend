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

const allowedHosts = parseCsvSet(process.env.TENANT_ALLOWED_HOSTS);
const hostTenantMap = parseHostTenantMap(process.env.TENANT_HOST_MAP);
const allowedTenants = parseCsvSet(process.env.TENANT_ALLOWLIST).size
  ? new Set(
    Array.from(parseCsvSet(process.env.TENANT_ALLOWLIST)).map((tenant) => normalizeTenant(tenant)),
  )
  : new Set<string>();

export const resolveTenant: RequestHandler = (req, res, next) => {
  let host = '';

  // Top-level browser navigations (e.g. the Google login link, which is a plain
  // <a href> to this backend) do not carry an Origin header — only fetch/XHR and
  // POST navigations do. Fall back to Referer for those cases.
  const originHeader = req.headers.origin || req.headers.referer;
  if (originHeader) {
    try {
      host = new URL(originHeader).hostname.trim().toLowerCase();
    } catch {
      res.status(400).json({ message: 'Missing hostname. Cannot resolve tenant.' });
      return;
    }
  }

  if (!host) {
    res.status(400).json({ message: 'Missing hostname. Cannot resolve tenant.' });
    return;
  }


  if (allowedHosts.size > 0 && !allowedHosts.has(host)) {
    res.status(403).json({ message: 'Host is not allowed.' });
    return;
  }

  const tenant = hostTenantMap.get(host);

  if (!tenant) {
    res.status(400).json({
      message: 'Tenant resolution failed. Configure TENANT_HOST_MAP',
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