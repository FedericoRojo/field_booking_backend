import assert from 'assert';
import { receiveWhatsAppWebhook } from '../presentation/controllers/whatsappController';

type InMemoryServicesResult = {
  services: any;
  reservations: any[];
  sessions: Map<string, any>;
  userResolveCount: { value: number };
};

function makePayload(messageId: string, text: string, from = '5491111111111', phoneNumberId = '1272653401669075') {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: phoneNumberId },
              messages: [
                {
                  id: messageId,
                  from,
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function createInMemoryServices(): InMemoryServicesResult {
  const sessions = new Map<string, any>();
  const processedMessageIds = new Set<string>();
  const reservations: any[] = [];
  const userResolveCount = { value: 0 };
  let nextReservationId = 1;

  const now = new Date();
  const slotStart = new Date(now.getTime() + 60 * 60 * 1000);
  const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);

  const services = {
    whatsappConversationService: {
      getSessionByPhone: async (clientPhone: string) => sessions.get(clientPhone) || null,
      upsertSessionByPhone: async (input: any) => {
        const current = sessions.get(input.clientPhone);
        const session = {
          id: current?.id || sessions.size + 1,
          client_phone: input.clientPhone,
          state: input.state,
          context: input.context || {},
          expires_at: input.expiresAt,
          last_processed_message_id: input.lastProcessedMessageId,
          created_at: current?.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        sessions.set(input.clientPhone, session);
        return session;
      },
      markInboundMessageProcessed: async (messageId: string) => {
        if (processedMessageIds.has(messageId)) {
          return false;
        }
        processedMessageIds.add(messageId);
        return true;
      },
      deleteExpiredSessions: async () => 0,
    },
    userService: {
      getOrCreateByWhatsAppIdentity: async () => {
        userResolveCount.value += 1;
        return { id: 321, name: 'Test User' };
      },
    },
    fieldTypeService: {
      getAll: async () => [
        { id: 1, name: 'futbol5' },
        { id: 2, name: 'padel' },
      ],
    },
    fieldTypeDurationPriceService: {
      getAll: async (fieldTypeId?: number) => {
        if (fieldTypeId === 1) {
          return [
            { id: 1, field_type_id: 1, slot_duration_minutes: 60, price_per_slot: 10000 },
            { id: 2, field_type_id: 1, slot_duration_minutes: 90, price_per_slot: 14000 },
          ];
        }
        return [];
      },
    },
    fieldService: {
      getAll: async () => [{ id: 10, name: 'Cancha 1', field_type_id: 1 }],
      getById: async (fieldId: number) => ({ id: fieldId, name: 'Cancha 1', field_type_id: 1 }),
    },
    availabilityService: {
      getAll: async () => [
        {
          id: 500,
          field_id: 10,
          start_datetime: slotStart.toISOString(),
          end_datetime: new Date(slotEnd.getTime() + 60 * 60 * 1000).toISOString(),
        },
      ],
    },
    reservationService: {
      getBookedIntervalsByFieldAndRange: async () => [],
      createInterval: async (payload: any) => {
        reservations.push(payload);
        return {
          id: nextReservationId++,
          status: payload.status || 'PENDING',
        };
      },
    },
    pricingRuleService: {
      getAll: async () => [],
    },
  };

  return { services, reservations, sessions, userResolveCount };
}

async function invokeWebhook(tenant: string, services: any, payload: any, phoneNumberId = '1272653401669075') {
  const result: { statusCode: number; body: any } = { statusCode: 200, body: null };

  const req: any = { body: payload };
  const res: any = {
    locals: {
      tenant,
      tenantResolutionSource: 'host',
      whatsappPhoneNumberId: phoneNumberId,
      services,
    },
    status(code: number) {
      result.statusCode = code;
      return this;
    },
    json(body: any) {
      result.body = body;
      return this;
    },
    send(body: any) {
      result.body = body;
      return this;
    },
  };

  await receiveWhatsAppWebhook(req, res, (err: unknown) => {
    if (err) {
      throw err;
    }
  });

  return result;
}

async function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    prev[key] = process.env[key];
    const value = vars[key];
    if (typeof value === 'undefined') {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    await fn();
  } finally {
    for (const key of Object.keys(vars)) {
      const previous = prev[key];
      if (typeof previous === 'undefined') {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
  }
}

async function testBookingEnabledFlowCreatesReservation() {
  const { services, reservations, sessions } = createInMemoryServices();
  const phone = '5491111111111';

  await withEnv(
    {
      WHATSAPP_ACCESS_TOKEN: 'test-token',
      WHATSAPP_OUTBOUND_MODE: 'text',
      WHATSAPP_ECHO_ENABLED: 'false',
      WHATSAPP_ROLLOUT_STAGE: 'booking-enabled',
      TENANT_WHATSAPP_ROLLOUT_MAP: '',
    },
    async () => {
      const messages = [
        makePayload('msg-1', 'hi', phone),
        makePayload('msg-2', 'futbol5', phone),
        makePayload('msg-3', '1h', phone),
        makePayload('msg-4', '1', phone),
        makePayload('msg-5', 'yes', phone),
      ];

      for (const payload of messages) {
        const response = await invokeWebhook('localhost', services, payload);
        assert.equal(response.statusCode, 200);
      }
    },
  );

  assert.equal(reservations.length, 1);
  assert.equal(reservations[0].status, 'PENDING');
  assert.equal(reservations[0].source, 'WHATSAPP');
  const finalSession = sessions.get(phone);
  assert.ok(finalSession);
  assert.equal(finalSession.state, 'IDLE');
}

async function testDuplicateWebhookIsIdempotent() {
  const { services } = createInMemoryServices();

  await withEnv(
    {
      WHATSAPP_ACCESS_TOKEN: 'test-token',
      WHATSAPP_OUTBOUND_MODE: 'text',
      WHATSAPP_ECHO_ENABLED: 'false',
      WHATSAPP_ROLLOUT_STAGE: 'booking-enabled',
      TENANT_WHATSAPP_ROLLOUT_MAP: '',
    },
    async () => {
      const payload = makePayload('dup-1', 'hi');

      const first = await invokeWebhook('localhost', services, payload);
      const second = await invokeWebhook('localhost', services, payload);

      assert.equal(first.statusCode, 200);
      assert.equal(second.statusCode, 200);
      assert.equal(second.body.processedMessages, 0);
      assert.equal(second.body.duplicateMessages, 1);
    },
  );
}

async function testDryRunDoesNotPersistReservation() {
  const { services, reservations, sessions } = createInMemoryServices();
  const phone = '5492222222222';

  await withEnv(
    {
      WHATSAPP_ACCESS_TOKEN: 'test-token',
      WHATSAPP_OUTBOUND_MODE: 'text',
      WHATSAPP_ECHO_ENABLED: 'false',
      WHATSAPP_ROLLOUT_STAGE: 'dry-run',
      TENANT_WHATSAPP_ROLLOUT_MAP: '',
    },
    async () => {
      const messages = [
        makePayload('dry-1', 'hi', phone),
        makePayload('dry-2', 'futbol5', phone),
        makePayload('dry-3', '1h', phone),
        makePayload('dry-4', '1', phone),
        makePayload('dry-5', 'yes', phone),
      ];

      for (const payload of messages) {
        const response = await invokeWebhook('localhost', services, payload);
        assert.equal(response.statusCode, 200);
      }
    },
  );

  assert.equal(reservations.length, 0);
  const finalSession = sessions.get(phone);
  assert.ok(finalSession);
  assert.equal(finalSession.context.lastReservationStatus, 'SIMULATED');
}

async function testParseOnlySkipsIdentityAndBooking() {
  const { services, reservations, userResolveCount, sessions } = createInMemoryServices();
  const phone = '5493333333333';

  await withEnv(
    {
      WHATSAPP_ACCESS_TOKEN: 'test-token',
      WHATSAPP_OUTBOUND_MODE: 'text',
      WHATSAPP_ECHO_ENABLED: 'true',
      WHATSAPP_ROLLOUT_STAGE: 'booking-enabled',
      TENANT_WHATSAPP_ROLLOUT_MAP: 'localhost=parse-only',
    },
    async () => {
      const response = await invokeWebhook('localhost', services, makePayload('parse-1', 'hi', phone));
      assert.equal(response.statusCode, 200);
      assert.equal(response.body.rolloutStage, 'parse-only');
    },
  );

  assert.equal(userResolveCount.value, 0);
  assert.equal(reservations.length, 0);
  const session = sessions.get(phone);
  assert.ok(session);
  assert.equal(session.state, 'IDLE');
}

async function run() {
  const originalFetch = (globalThis as any).fetch;
  (globalThis as any).fetch = async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => ({}),
  });

  try {
    const tests: Array<{ name: string; fn: () => Promise<void> }> = [
      { name: 'booking-enabled flow creates reservation', fn: testBookingEnabledFlowCreatesReservation },
      { name: 'idempotency skips duplicate webhook', fn: testDuplicateWebhookIsIdempotent },
      { name: 'dry-run simulates without reservation', fn: testDryRunDoesNotPersistReservation },
      { name: 'parse-only skips identity and booking', fn: testParseOnlySkipsIdentityAndBooking },
    ];

    for (const test of tests) {
      await test.fn();
      console.log(`PASS ${test.name}`);
    }

    console.log(`All ${tests.length} webhook integration tests passed.`);
  } finally {
    (globalThis as any).fetch = originalFetch;
  }
}

run().catch((err) => {
  console.error('Webhook integration tests failed:', err);
  process.exit(1);
});
