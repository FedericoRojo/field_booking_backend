export type WhatsAppConversationState =
  | 'IDLE'
  | 'AWAITING_FIELD_TYPE'
  | 'AWAITING_DURATION'
  | 'AWAITING_SLOT_SELECTION'
  | 'AWAITING_CONFIRMATION';

export interface WhatsAppConversationSession {
  id: number;
  client_phone: string;
  state: WhatsAppConversationState;
  context: Record<string, unknown>;
  expires_at: string;
  last_processed_message_id?: string;
  created_at: string;
  updated_at: string;
}

export interface UpsertWhatsAppConversationSessionInput {
  clientPhone: string;
  state: WhatsAppConversationState;
  context: Record<string, unknown>;
  expiresAt: string;
  lastProcessedMessageId?: string;
}

export interface IWhatsAppConversationRepository {
  getSessionByPhone(clientPhone: string): Promise<WhatsAppConversationSession | null>;
  upsertSessionByPhone(input: UpsertWhatsAppConversationSessionInput): Promise<WhatsAppConversationSession>;
  markInboundMessageProcessed(messageId: string, clientPhone: string, messageType: string): Promise<boolean>;
  deleteExpiredSessions(nowIso?: string): Promise<number>;
}
