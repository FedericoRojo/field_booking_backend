const PHONE_REGEX = /^\d{8,20}$/;

export function normalizeEmail(input: string): string {
  return String(input || '').trim().toLowerCase();
}

export function normalizePhone(input: string): string {
  const digitsOnly = String(input || '').replace(/\D/g, '');

  if (!PHONE_REGEX.test(digitsOnly)) {
    throw new Error('Invalid phone format. Expected 8 to 20 digits.');
  }

  return digitsOnly;
}
