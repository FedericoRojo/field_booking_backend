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

export function buildWhatsAppProvisionalEmail(phone: string): string {
  const normalizedPhone = normalizePhone(phone);
  return `wa_${normalizedPhone}@whatsapp.local`;
}

export function isWhatsAppProvisionalEmail(email: string): boolean {
  const normalizedEmail = normalizeEmail(email);
  return /^wa_\d{8,20}@whatsapp\.local$/.test(normalizedEmail);
}
