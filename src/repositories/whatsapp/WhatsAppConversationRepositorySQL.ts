import {
  IWhatsAppConversationRepository,
  UpsertWhatsAppConversationSessionInput,
  WhatsAppConversationSession,
} from '../../domain/whatsapp/WhatsAppConversationRepository';
import { QueryRunner } from '../../infrastructure/db/adapter';
import { normalizePhone } from '../../utils/identity';

export class WhatsAppConversationRepositorySQL implements IWhatsAppConversationRepository {
  constructor(private db: QueryRunner) {}

  private mapSession(row: any): WhatsAppConversationSession {
    return {
      id: row.id,
      client_phone: row.client_phone,
      state: row.state,
      context: row.context || {},
      expires_at: row.expires_at,
      last_processed_message_id: row.last_processed_message_id || undefined,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  async getSessionByPhone(clientPhone: string): Promise<WhatsAppConversationSession | null> {
    const normalizedPhone = normalizePhone(clientPhone);

    const { rows } = await this.db.query(
      `SELECT *
       FROM "WhatsAppConversationSession"
       WHERE client_phone = $1
       LIMIT 1`,
      [normalizedPhone],
    );

    return rows[0] ? this.mapSession(rows[0]) : null;
  }

  async upsertSessionByPhone(input: UpsertWhatsAppConversationSessionInput): Promise<WhatsAppConversationSession> {
    const normalizedPhone = normalizePhone(input.clientPhone);

    const { rows } = await this.db.query(
      `INSERT INTO "WhatsAppConversationSession" (
          client_phone,
          state,
          context,
          expires_at,
          last_processed_message_id,
          updated_at
       )
       VALUES ($1, $2, $3::jsonb, $4::timestamptz, $5, now())
       ON CONFLICT (client_phone)
       DO UPDATE SET
         state = EXCLUDED.state,
         context = EXCLUDED.context,
         expires_at = EXCLUDED.expires_at,
         last_processed_message_id = COALESCE(EXCLUDED.last_processed_message_id, "WhatsAppConversationSession".last_processed_message_id),
         updated_at = now()
       RETURNING *`,
      [
        normalizedPhone,
        input.state,
        JSON.stringify(input.context || {}),
        input.expiresAt,
        input.lastProcessedMessageId || null,
      ],
    );

    return this.mapSession(rows[0]);
  }

  async markInboundMessageProcessed(messageId: string, clientPhone: string, messageType: string): Promise<boolean> {
    const normalizedMessageId = String(messageId || '').trim();
    if (!normalizedMessageId) {
      return false;
    }

    const normalizedPhone = normalizePhone(clientPhone);
    const normalizedType = String(messageType || '').trim() || 'unknown';

    const result = await this.db.query(
      `INSERT INTO "WhatsAppInboundMessage" (
          message_id,
          client_phone,
          message_type
       )
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id)
       DO NOTHING`,
      [normalizedMessageId, normalizedPhone, normalizedType],
    );

    return result.rowCount > 0;
  }

  async deleteExpiredSessions(nowIso: string = new Date().toISOString()): Promise<number> {
    const result = await this.db.query(
      `DELETE FROM "WhatsAppConversationSession"
       WHERE expires_at <= $1::timestamptz`,
      [nowIso],
    );

    return result.rowCount;
  }
}
