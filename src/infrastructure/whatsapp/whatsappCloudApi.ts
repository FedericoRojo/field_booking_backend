type SendWhatsAppTextMessageInput = {
  phoneNumberId: string;
  to: string;
  text: string;
};

type InteractiveListRow = {
  id: string;
  title: string;
  description?: string;
};

type InteractiveListSection = {
  title?: string;
  rows: InteractiveListRow[];
};

type SendWhatsAppInteractiveListInput = {
  phoneNumberId: string;
  to: string;
  bodyText: string;
  buttonText: string;
  sections: InteractiveListSection[];
  headerText?: string;
  footerText?: string;
};

type InteractiveReplyButton = {
  id: string;
  title: string;
};

type SendWhatsAppReplyButtonsInput = {
  phoneNumberId: string;
  to: string;
  bodyText: string;
  buttons: InteractiveReplyButton[];
  headerText?: string;
  footerText?: string;
};

function parsePhoneTokenMap(input: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!input) {
    return map;
  }

  for (const pair of input.split(',').map((value) => value.trim()).filter(Boolean)) {
    const [rawPhoneNumberId, rawToken] = pair.split('=').map((value) => value.trim());
    if (!rawPhoneNumberId || !rawToken) {
      throw new Error('Invalid WHATSAPP_PHONE_TOKEN_MAP format. Expected "phone_number_id=token" pairs.');
    }

    map.set(rawPhoneNumberId, rawToken);
  }

  return map;
}

const phoneTokenMap = parsePhoneTokenMap(process.env.WHATSAPP_PHONE_TOKEN_MAP);

function getAccessToken(phoneNumberId: string): string {
  const tokenFromMap = phoneTokenMap.get(phoneNumberId);
  if (tokenFromMap) {
    return tokenFromMap;
  }

  const defaultToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  if (!defaultToken) {
    throw new Error('Missing WhatsApp access token. Configure WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_TOKEN_MAP.');
  }

  return defaultToken;
}

function truncate(input: string, maxLength: number): string {
  const text = String(input || '').trim();
  if (!text) return '';
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) {
    return text.slice(0, maxLength);
  }
  return text.slice(0, maxLength - 3).trimEnd() + '...';
}

function normalizeRecipientPhoneNumber(to: string): string {
  const digitsOnly = String(to || '').replace(/\D/g, '');
  if (!digitsOnly) {
    return '';
  }

  // Cloud API sandbox often requires AR recipients without the mobile "9" prefix.
  if (digitsOnly.startsWith('549') && digitsOnly.length >= 12) {
    return `54${digitsOnly.slice(3)}`;
  }

  return digitsOnly;
}

async function postWhatsAppMessage(phoneNumberId: string, body: Record<string, unknown>): Promise<void> {
  const apiVersion = String(process.env.WHATSAPP_API_VERSION || 'v20.0').trim();
  const accessToken = getAccessToken(phoneNumberId);
  const endpoint = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as any;
    const providerMessage = payload?.error?.message || payload?.message || response.statusText;
    throw new Error(`WhatsApp send failed: ${providerMessage}`);
  }
}

export async function sendWhatsAppTextMessage(input: SendWhatsAppTextMessageInput): Promise<void> {
  const normalizedRecipient = normalizeRecipientPhoneNumber(input.to);
  await postWhatsAppMessage(input.phoneNumberId, {
    messaging_product: 'whatsapp',
    to: normalizedRecipient,
    type: 'text',
    text: {
      body: input.text,
    },
  });
}

export async function sendWhatsAppInteractiveListMessage(input: SendWhatsAppInteractiveListInput): Promise<void> {
  const normalizedRecipient = normalizeRecipientPhoneNumber(input.to);
  const sections = (input.sections || [])
    .filter((section) => Array.isArray(section.rows) && section.rows.length > 0)
    .slice(0, 10)
    .map((section) => ({
      ...(section.title ? { title: truncate(section.title, 24) } : {}),
      rows: section.rows.slice(0, 10).map((row) => ({
        id: truncate(row.id, 200),
        title: truncate(row.title, 24),
        ...(row.description ? { description: truncate(row.description, 72) } : {}),
      })),
    }));

  if (!sections.length) {
    throw new Error('Interactive list requires at least one section with rows');
  }

  await postWhatsAppMessage(input.phoneNumberId, {
    messaging_product: 'whatsapp',
    to: normalizedRecipient,
    type: 'interactive',
    interactive: {
      type: 'list',
      ...(input.headerText ? { header: { type: 'text', text: truncate(input.headerText, 60) } } : {}),
      body: { text: truncate(input.bodyText, 1024) },
      ...(input.footerText ? { footer: { text: truncate(input.footerText, 60) } } : {}),
      action: {
        button: truncate(input.buttonText, 20),
        sections,
      },
    },
  });
}

export async function sendWhatsAppReplyButtonsMessage(input: SendWhatsAppReplyButtonsInput): Promise<void> {
  const normalizedRecipient = normalizeRecipientPhoneNumber(input.to);
  const buttons = (input.buttons || [])
    .filter((button) => String(button?.id || '').trim() && String(button?.title || '').trim())
    .slice(0, 3)
    .map((button) => ({
      type: 'reply',
      reply: {
        id: truncate(button.id, 200),
        title: truncate(button.title, 20),
      },
    }));

  if (!buttons.length) {
    throw new Error('Interactive reply buttons require at least one button');
  }

  await postWhatsAppMessage(input.phoneNumberId, {
    messaging_product: 'whatsapp',
    to: normalizedRecipient,
    type: 'interactive',
    interactive: {
      type: 'button',
      ...(input.headerText ? { header: { type: 'text', text: truncate(input.headerText, 60) } } : {}),
      body: { text: truncate(input.bodyText, 1024) },
      ...(input.footerText ? { footer: { text: truncate(input.footerText, 60) } } : {}),
      action: { buttons },
    },
  });
}
