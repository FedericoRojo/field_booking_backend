import crypto from 'crypto';

// Signed OAuth `state` parameter carrying the tenant across the MercadoPago
// authorization redirect. The callback URL is fixed and shared by all tenants,
// so the tenant travels inside `state` — and it MUST be tamper-proof: an
// unsigned state would let an attacker link their own MP account to another
// tenant and capture its payments.
//
// Format (base64url-encoded): `tenant:expiresAtMs:hmac` where
// hmac = HMAC-SHA256(`tenant:expiresAtMs`, ENCRYPTION_KEY).

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getStateKey(): Buffer {
  const keyHex = process.env.ENCRYPTION_KEY;
  if (!keyHex) {
    throw new Error('ENCRYPTION_KEY is not defined in environment variables');
  }
  return Buffer.from(keyHex, 'hex');
}

function computeHmac(payload: string): string {
  return crypto.createHmac('sha256', getStateKey()).update(payload).digest('hex');
}

export function signOAuthState(tenant: string): string {
  const expiresAtMs = Date.now() + STATE_TTL_MS;
  const payload = `${tenant}:${expiresAtMs}`;
  const hmac = computeHmac(payload);
  return Buffer.from(`${payload}:${hmac}`, 'utf8').toString('base64url');
}

/**
 * Verifies a state produced by signOAuthState.
 * Returns the tenant name, or null if the state is malformed, tampered, or expired.
 */
export function verifyOAuthState(state: string): string | null {
  let decoded: string;
  try {
    decoded = Buffer.from(state, 'base64url').toString('utf8');
  } catch {
    return null;
  }

  const parts = decoded.split(':');
  if (parts.length !== 3) return null;

  const [tenant, expiresAtRaw, receivedHmac] = parts;
  const expiresAtMs = Number(expiresAtRaw);
  if (!tenant || !expiresAtRaw || Number.isNaN(expiresAtMs)) return null;

  const expectedHmac = computeHmac(`${tenant}:${expiresAtRaw}`);
  const expected = Buffer.from(expectedHmac, 'utf8');
  const received = Buffer.from(receivedHmac, 'utf8');
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
    return null;
  }

  if (Date.now() > expiresAtMs) return null;

  return tenant;
}
