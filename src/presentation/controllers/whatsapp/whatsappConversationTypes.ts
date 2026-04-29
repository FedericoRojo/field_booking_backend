import { WhatsAppConversationState } from '../../../domain/whatsapp/WhatsAppConversationRepository';

export type InboundWhatsAppMessage = {
  id: string;
  from: string;
  type: string;
  text?: string;
  phoneNumberId: string;
};

export type ConversationSlotOption = {
  fieldId: number;
  fieldName: string;
  startDatetime: string;
  endDatetime: string;
  durationMinutes: number;
};

export type ConversationContext = Record<string, unknown> & {
  tenant?: string;
  rolloutStage?: 'parse-only' | 'dry-run' | 'booking-enabled';
  bookingEnabled?: boolean;
  userId?: number;
  selectedFieldTypeId?: number;
  selectedFieldTypeName?: string;
  selectedDurationMinutes?: number;
  slotOptions?: ConversationSlotOption[];
  selectedSlot?: ConversationSlotOption;
};

export type ConversationStepResult = {
  state: WhatsAppConversationState;
  context: ConversationContext;
  reply: string;
};
