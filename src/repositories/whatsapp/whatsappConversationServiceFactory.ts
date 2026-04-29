import {
  IWhatsAppConversationRepository,
  UpsertWhatsAppConversationSessionInput,
} from '../../domain/whatsapp/WhatsAppConversationRepository';

export function whatsappConversationServiceFactory(repo: IWhatsAppConversationRepository) {
  return {
    getSessionByPhone: (clientPhone: string) => repo.getSessionByPhone(clientPhone),
    upsertSessionByPhone: (input: UpsertWhatsAppConversationSessionInput) => repo.upsertSessionByPhone(input),
    markInboundMessageProcessed: (messageId: string, clientPhone: string, messageType: string) =>
      repo.markInboundMessageProcessed(messageId, clientPhone, messageType),
    deleteExpiredSessions: (nowIso?: string) => repo.deleteExpiredSessions(nowIso),
  };
}
