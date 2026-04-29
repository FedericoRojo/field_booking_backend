import { RequestHandler } from 'express';
import { WhatsAppConversationState } from '../../domain/whatsapp/WhatsAppConversationRepository';
import {
  sendWhatsAppInteractiveListMessage,
  sendWhatsAppReplyButtonsMessage,
  sendWhatsAppTextMessage,
} from '../../infrastructure/whatsapp/whatsappCloudApi';
import { formatDateUtc, formatTimeUtc, toConversationContext } from './whatsapp/whatsappFormatting';
import { runConversationStep } from './whatsapp/whatsappConversationEngine';
import { ConversationContext, ConversationSlotOption, InboundWhatsAppMessage } from './whatsapp/whatsappConversationTypes';
import {
  buildSessionExpiryIso,
  extractInboundMessages,
  getOutboundMode,
  getSessionTtlMinutes,
  getTenantRolloutStage,
  getTenantTimeZone,
  getWebhookVerifyToken,
  isValidWebhookPayload,
  shouldLogWebhookProcessing,
  WhatsAppOutboundMode,
  WhatsAppRolloutStage,
} from './whatsapp/whatsappWebhookUtils';

function logWebhook(debug: boolean, event: string, metadata: Record<string, unknown>): void {
  if (!debug) return;
  console.log('[WhatsAppWebhook]', {
    event,
    ...metadata,
  });
}

function normalizeSlotOptions(context: ConversationContext): ConversationSlotOption[] {
  if (!Array.isArray(context.slotOptions)) {
    return [];
  }

  return context.slotOptions.filter((slot) =>
    slot &&
    typeof slot.fieldName === 'string' &&
    typeof slot.startDatetime === 'string' &&
    typeof slot.endDatetime === 'string',
  );
}

async function sendConversationReply(
  outboundMode: WhatsAppOutboundMode,
  phoneNumberId: string,
  clientPhone: string,
  state: WhatsAppConversationState,
  context: ConversationContext,
  replyText: string,
  timeZone: string,
): Promise<'text' | 'interactive_list' | 'interactive_buttons'> {
  if (outboundMode === 'interactive' && state === 'AWAITING_SLOT_SELECTION') {
    const slotOptions = normalizeSlotOptions(context).slice(0, 10);
    if (slotOptions.length) {
      await sendWhatsAppInteractiveListMessage({
        phoneNumberId,
        to: clientPhone,
        bodyText: 'Select one available slot.',
        buttonText: 'Choose slot',
        sections: [
          {
            title: 'Available slots',
            rows: slotOptions.map((slot, index) => ({
              id: String(index + 1),
              title: `${index + 1}. ${formatDateUtc(slot.startDatetime, timeZone)} ${formatTimeUtc(slot.startDatetime, timeZone)}`,
              description: `${slot.fieldName} ${formatTimeUtc(slot.startDatetime, timeZone)}-${formatTimeUtc(slot.endDatetime, timeZone)}`,
            })),
          },
        ],
        footerText: 'You can also reply with the slot number.',
      });
      return 'interactive_list';
    }
  }

  if (outboundMode === 'interactive' && state === 'AWAITING_CONFIRMATION') {
    await sendWhatsAppReplyButtonsMessage({
      phoneNumberId,
      to: clientPhone,
      bodyText: replyText,
      buttons: [
        { id: 'yes', title: 'Yes' },
        { id: 'no', title: 'No' },
      ],
      footerText: 'Choose an option or reply in text.',
    });
    return 'interactive_buttons';
  }

  await sendWhatsAppTextMessage({
    phoneNumberId,
    to: clientPhone,
    text: replyText,
  });
  return 'text';
}

export const verifyWhatsAppWebhook: RequestHandler = async (req, res) => {
  const mode = String(req.query['hub.mode'] || '').trim();
  const verifyToken = String(req.query['hub.verify_token'] || '').trim();
  const challenge = String(req.query['hub.challenge'] || '').trim();

  const expectedToken = getWebhookVerifyToken();
  if (!expectedToken) {
    res.status(500).json({ message: 'WHATSAPP_VERIFY_TOKEN is not configured.' });
    return;
  }

  if (mode === 'subscribe' && verifyToken === expectedToken) {
    res.status(200).send(challenge);
    return;
  }

  res.status(403).json({ message: 'Webhook verification failed.' });
};

type WebhookRuntime = {
  debug: boolean;
  tenant: string;
  timeZone: string;
  tenantResolutionSource: string;
  whatsappPhoneNumberId?: string;
  echoEnabled: boolean;
  outboundMode: WhatsAppOutboundMode;
  rolloutStage: WhatsAppRolloutStage;
  bookingEnabled: boolean;
  sessionTtlMinutes: number;
  services: any;
};

type WebhookMetrics = {
  processedMessages: number;
  duplicateMessages: number;
  sentReplies: number;
  interactiveReplies: number;
  outboundFailures: number;
  processingErrors: number;
  failedMessageIds: string[];
};

type MessageOutcome = Omit<WebhookMetrics, 'failedMessageIds'> & {
  failedMessageId?: string | null;
};

function buildWebhookRuntime(res: any): WebhookRuntime {
  const tenant = String(res.locals.tenant || '');
  const rolloutStage = getTenantRolloutStage(tenant);
  const timeZone = getTenantTimeZone(tenant);

  return {
    debug: shouldLogWebhookProcessing(),
    tenant,
    timeZone,
    tenantResolutionSource: String(res.locals.tenantResolutionSource || 'host'),
    whatsappPhoneNumberId: res.locals.whatsappPhoneNumberId,
    echoEnabled: String(process.env.WHATSAPP_ECHO_ENABLED || 'false').trim().toLowerCase() === 'true',
    outboundMode: getOutboundMode(),
    rolloutStage,
    bookingEnabled: rolloutStage === 'booking-enabled',
    sessionTtlMinutes: getSessionTtlMinutes(),
    services: res.locals.services as any,
  };
}

function createInitialMetrics(): WebhookMetrics {
  return {
    processedMessages: 0,
    duplicateMessages: 0,
    sentReplies: 0,
    interactiveReplies: 0,
    outboundFailures: 0,
    processingErrors: 0,
    failedMessageIds: [],
  };
}

function appendFailedMessageId(metrics: WebhookMetrics, messageId?: string | null): void {
  if (!messageId || metrics.failedMessageIds.length >= 10) {
    return;
  }
  metrics.failedMessageIds.push(messageId);
}

function applyMessageOutcome(metrics: WebhookMetrics, outcome: MessageOutcome): void {
  metrics.processedMessages += outcome.processedMessages;
  metrics.duplicateMessages += outcome.duplicateMessages;
  metrics.sentReplies += outcome.sentReplies;
  metrics.interactiveReplies += outcome.interactiveReplies;
  metrics.outboundFailures += outcome.outboundFailures;
  metrics.processingErrors += outcome.processingErrors;
  appendFailedMessageId(metrics, outcome.failedMessageId);
}

async function resolveConversationTransition(
  currentState: WhatsAppConversationState,
  nextContext: ConversationContext,
  message: InboundWhatsAppMessage,
  runtime: WebhookRuntime,
): Promise<{
  stateAfterStep: WhatsAppConversationState;
  contextAfterStep: ConversationContext;
  replyMessage: string | null;
  hasConversationInput: boolean;
}> {
  let stateAfterStep = currentState;
  let contextAfterStep = nextContext;
  let replyMessage: string | null = null;

  const hasConversationInput = typeof message.text === 'string' && message.text.trim().length > 0;

  if (hasConversationInput && runtime.rolloutStage !== 'parse-only') {
    const conversationResult = await runConversationStep(
      currentState,
      nextContext,
      message.text || '',
      runtime.services,
      runtime.timeZone,
    );

    stateAfterStep = conversationResult.state;
    contextAfterStep = {
      ...contextAfterStep,
      ...conversationResult.context,
    };
    replyMessage = conversationResult.reply;
  } else if (hasConversationInput && runtime.rolloutStage === 'parse-only' && runtime.echoEnabled) {
    stateAfterStep = 'IDLE';
    contextAfterStep = {
      ...nextContext,
      selectedFieldTypeId: undefined,
      selectedFieldTypeName: undefined,
      selectedDurationMinutes: undefined,
      slotOptions: undefined,
      selectedSlot: undefined,
    };
    replyMessage = 'Booking is not enabled for this tenant yet. Your message was received in parse-only mode.';
  }

  return {
    stateAfterStep,
    contextAfterStep,
    replyMessage,
    hasConversationInput,
  };
}

async function persistSessionAndSendReply(
  message: InboundWhatsAppMessage,
  runtime: WebhookRuntime,
  stateAfterStep: WhatsAppConversationState,
  contextAfterStep: ConversationContext,
  replyMessage: string | null,
  hasConversationInput: boolean,
): Promise<Pick<MessageOutcome, 'sentReplies' | 'interactiveReplies' | 'outboundFailures' | 'failedMessageId'>> {
  await runtime.services.whatsappConversationService.upsertSessionByPhone({
    clientPhone: message.from,
    state: stateAfterStep,
    context: contextAfterStep,
    expiresAt: buildSessionExpiryIso(runtime.sessionTtlMinutes),
    lastProcessedMessageId: message.id,
  });

  if (!hasConversationInput) {
    return {
      sentReplies: 0,
      interactiveReplies: 0,
      outboundFailures: 0,
      failedMessageId: null,
    };
  }

  const sourcePhoneNumberId = runtime.whatsappPhoneNumberId || message.phoneNumberId;
  if (sourcePhoneNumberId && message.from) {
    const outboundText = replyMessage || (runtime.echoEnabled
      ? `Hi! Tenant ${runtime.tenant} received your message. Bot booking flow is the next step to implement.`
      : null);

    if (!outboundText) {
      return {
        sentReplies: 0,
        interactiveReplies: 0,
        outboundFailures: 0,
        failedMessageId: null,
      };
    }

    try {
      const channel = await sendConversationReply(
        runtime.outboundMode,
        sourcePhoneNumberId,
        message.from,
        stateAfterStep,
        contextAfterStep,
        outboundText,
        runtime.timeZone,
      );

      return {
        sentReplies: 1,
        interactiveReplies: channel !== 'text' ? 1 : 0,
        outboundFailures: 0,
        failedMessageId: null,
      };
    } catch (sendErr) {
      const sendReason = sendErr instanceof Error ? sendErr.message : 'unknown send error';
      logWebhook(runtime.debug, 'outbound_send_failed', {
        messageId: message.id,
        from: message.from,
        reason: sendReason,
      });

      return {
        sentReplies: 0,
        interactiveReplies: 0,
        outboundFailures: 1,
        failedMessageId: message.id,
      };
    }
  }

  if (replyMessage) {
    logWebhook(runtime.debug, 'outbound_skipped_missing_phone_number_id', {
      messageId: message.id,
      from: message.from,
    });

    return {
      sentReplies: 0,
      interactiveReplies: 0,
      outboundFailures: 1,
      failedMessageId: message.id,
    };
  }

  return {
    sentReplies: 0,
    interactiveReplies: 0,
    outboundFailures: 0,
    failedMessageId: null,
  };
}

async function processInboundMessage(
  message: InboundWhatsAppMessage,
  runtime: WebhookRuntime,
  now: Date,
): Promise<MessageOutcome> {
  let processedMessages = 0;

  try {
    if (!message.id || !message.from) {
      return {
        processedMessages: 0,
        duplicateMessages: 0,
        sentReplies: 0,
        interactiveReplies: 0,
        outboundFailures: 0,
        processingErrors: 0,
      };
    }

    const isNewInboundMessage = await runtime.services.whatsappConversationService.markInboundMessageProcessed(
      message.id,
      message.from,
      message.type,
    );

    if (!isNewInboundMessage) {
      logWebhook(runtime.debug, 'inbound_duplicate_skipped', {
        messageId: message.id,
        from: message.from,
        messageType: message.type,
      });

      return {
        processedMessages: 0,
        duplicateMessages: 1,
        sentReplies: 0,
        interactiveReplies: 0,
        outboundFailures: 0,
        processingErrors: 0,
      };
    }

    processedMessages = 1;

    const resolvedUser = runtime.bookingEnabled || runtime.rolloutStage === 'dry-run'
      ? await runtime.services.userService.getOrCreateByWhatsAppIdentity(message.from)
      : null;
    const existingSession = await runtime.services.whatsappConversationService.getSessionByPhone(message.from);

    const isSessionExpired = existingSession
      ? new Date(existingSession.expires_at).getTime() <= now.getTime()
      : false;

    const currentState: WhatsAppConversationState = isSessionExpired
      ? 'IDLE'
      : ((existingSession?.state || 'IDLE') as WhatsAppConversationState);

    const currentContext = toConversationContext(
      isSessionExpired ? {} : (existingSession?.context as Record<string, unknown>),
    );

    const nextContext: ConversationContext = {
      ...currentContext,
      tenant: runtime.tenant,
      rolloutStage: runtime.rolloutStage,
      bookingEnabled: runtime.bookingEnabled,
      userId: resolvedUser?.id || currentContext.userId,
      lastInboundMessageId: message.id,
      lastInboundMessageType: message.type,
      lastInboundMessageText: message.text || null,
      lastInboundAt: new Date().toISOString(),
    };

    const transition = await resolveConversationTransition(currentState, nextContext, message, runtime);
    const outboundOutcome = await persistSessionAndSendReply(
      message,
      runtime,
      transition.stateAfterStep,
      transition.contextAfterStep,
      transition.replyMessage,
      transition.hasConversationInput,
    );

    return {
      processedMessages,
      duplicateMessages: 0,
      sentReplies: outboundOutcome.sentReplies,
      interactiveReplies: outboundOutcome.interactiveReplies,
      outboundFailures: outboundOutcome.outboundFailures,
      processingErrors: 0,
      failedMessageId: outboundOutcome.failedMessageId,
    };
  } catch (messageErr) {
    const reason = messageErr instanceof Error ? messageErr.message : 'unknown processing error';
    logWebhook(runtime.debug, 'message_processing_failed', {
      messageId: message.id || null,
      from: message.from || null,
      reason,
    });

    return {
      processedMessages,
      duplicateMessages: 0,
      sentReplies: 0,
      interactiveReplies: 0,
      outboundFailures: 0,
      processingErrors: 1,
      failedMessageId: message.id || null,
    };
  }
}

export const receiveWhatsAppWebhook: RequestHandler = async (req, res, next) => {
  try {
    const payload = req.body;
    const runtime = buildWebhookRuntime(res);

    if (!isValidWebhookPayload(payload)) {
      res.status(400).json({ message: 'Invalid WhatsApp payload.' });
      return;
    }

    const messages = extractInboundMessages(payload);
    logWebhook(runtime.debug, 'inbound_received', {
      tenant: runtime.tenant,
      timeZone: runtime.timeZone,
      tenantResolutionSource: runtime.tenantResolutionSource,
      handledMessages: messages.length,
      outboundMode: runtime.outboundMode,
      rolloutStage: runtime.rolloutStage,
    });

    const metrics = createInitialMetrics();
    const now = new Date();

    for (const message of messages) {
      const outcome = await processInboundMessage(message, runtime, now);
      applyMessageOutcome(metrics, outcome);
    }

    const expiredSessionsRemoved = await runtime.services.whatsappConversationService.deleteExpiredSessions();

    logWebhook(runtime.debug, 'inbound_processed', {
      tenant: runtime.tenant,
      timeZone: runtime.timeZone,
      handledMessages: messages.length,
      processedMessages: metrics.processedMessages,
      duplicateMessages: metrics.duplicateMessages,
      sentReplies: metrics.sentReplies,
      interactiveReplies: metrics.interactiveReplies,
      outboundFailures: metrics.outboundFailures,
      processingErrors: metrics.processingErrors,
      expiredSessionsRemoved,
      rolloutStage: runtime.rolloutStage,
    });

    res.status(200).json({
      received: true,
      tenant: runtime.tenant,
      timeZone: runtime.timeZone,
      tenantResolutionSource: runtime.tenantResolutionSource,
      handledMessages: messages.length,
      processedMessages: metrics.processedMessages,
      duplicateMessages: metrics.duplicateMessages,
      sentReplies: metrics.sentReplies,
      interactiveReplies: metrics.interactiveReplies,
      outboundFailures: metrics.outboundFailures,
      processingErrors: metrics.processingErrors,
      failedMessageIds: metrics.failedMessageIds,
      expiredSessionsRemoved,
      outboundMode: runtime.outboundMode,
      rolloutStage: runtime.rolloutStage,
    });
  } catch (err) {
    next(err);
  }
};
