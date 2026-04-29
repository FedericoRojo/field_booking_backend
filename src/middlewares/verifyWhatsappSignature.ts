import crypto from 'crypto';
import { RequestHandler } from 'express';

function shouldLogInboundWebhook(): boolean {
  return String(process.env.WHATSAPP_LOG_INBOUND || 'false').trim().toLowerCase() === 'true';
}

function timingSafeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export const verifyWhatsappSignature: RequestHandler = (req, res, next) => {
  const debug = shouldLogInboundWebhook();
  const appSecret = String(process.env.WHATSAPP_APP_SECRET || '').trim();
  if (debug) {
    console.log('[WhatsAppWebhook] signature middleware hit', {
      method: req.method,
      path: req.originalUrl || req.path,
      host: req.hostname,
      tenant: res.locals.tenant,
      tenantResolutionSource: res.locals.tenantResolutionSource || 'host',
      hasSignatureHeader: Boolean(req.headers['x-hub-signature-256']),
      hasRawBody: Boolean(req.rawBody),
    });
  }

  if (!appSecret) {
    if (debug) {
      console.log('[WhatsAppWebhook] signature rejected: WHATSAPP_APP_SECRET missing');
    }
    res.status(500).json({ message: 'WHATSAPP_APP_SECRET is not configured.' });
    return;
  }

  const signatureHeader = String(req.headers['x-hub-signature-256'] || '').trim();
  if (!signatureHeader.startsWith('sha256=')) {
    if (debug) {
      console.log('[WhatsAppWebhook] signature rejected: invalid x-hub-signature-256 header');
    }
    res.status(401).json({ message: 'Invalid WhatsApp signature header.' });
    return;
  }

  if (!req.rawBody) {
    if (debug) {
      console.log('[WhatsAppWebhook] signature rejected: raw body missing');
    }
    res.status(400).json({ message: 'Missing raw request body for signature verification.' });
    return;
  }

  const expected = `sha256=${crypto
    .createHmac('sha256', appSecret)
    .update(req.rawBody)
    .digest('hex')}`;

  if (!timingSafeEqual(signatureHeader, expected)) {
    if (debug) {
      console.log('[WhatsAppWebhook] signature rejected: digest mismatch');
    }
    res.status(401).json({ message: 'WhatsApp signature verification failed.' });
    return;
  }

  if (debug) {
    console.log('[WhatsAppWebhook] signature accepted');
  }

  next();
};
