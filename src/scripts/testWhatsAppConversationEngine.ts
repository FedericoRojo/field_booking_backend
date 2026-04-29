import assert from 'assert';
import { runConversationStep } from '../presentation/controllers/whatsapp/whatsappConversationEngine';
import { ConversationContext, ConversationSlotOption } from '../presentation/controllers/whatsapp/whatsappConversationTypes';

function makeServices(overrides: Partial<any> = {}) {
  const now = new Date();
  const slotStart = new Date(now.getTime() + 60 * 60 * 1000);
  const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);

  const fieldTypes = [
    { id: 1, name: 'futbol5' },
    { id: 2, name: 'padel' },
  ];

  const fields = [
    { id: 10, name: 'Cancha 1', field_type_id: 1 },
  ];

  const availabilities = [
    {
      id: 100,
      field_id: 10,
      start_datetime: slotStart.toISOString(),
      end_datetime: new Date(slotEnd.getTime() + 60 * 60 * 1000).toISOString(),
    },
  ];

  return {
    fieldTypeService: {
      getAll: async () => fieldTypes,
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
      getAll: async () => fields,
      getById: async (id: number) => fields.find((field) => field.id === id) || null,
    },
    availabilityService: {
      getAll: async () => availabilities,
    },
    reservationService: {
      getBookedIntervalsByFieldAndRange: async () => [],
      createInterval: async (payload: any) => ({
        id: 777,
        status: payload.status || 'PENDING',
      }),
    },
    pricingRuleService: {
      getAll: async () => [],
    },
    ...overrides,
  };
}

async function testIdleMovesToFieldTypePrompt() {
  const services = makeServices();
  const result = await runConversationStep('IDLE', {}, 'hi', services);

  assert.equal(result.state, 'AWAITING_FIELD_TYPE');
  assert.ok(result.reply.includes('What type of field'));
  assert.ok(result.reply.includes('1. futbol5'));
}

async function testFieldTypeThenDuration() {
  const services = makeServices();
  const result = await runConversationStep('AWAITING_FIELD_TYPE', {}, 'futbol5', services);

  assert.equal(result.state, 'AWAITING_DURATION');
  assert.equal(result.context.selectedFieldTypeId, 1);
  assert.ok(result.reply.includes('What duration do you prefer'));
}

async function testDurationThenSlots() {
  const services = makeServices();
  const context: ConversationContext = {
    selectedFieldTypeId: 1,
    selectedFieldTypeName: 'futbol5',
  };

  const result = await runConversationStep('AWAITING_DURATION', context, '1h', services);

  assert.equal(result.state, 'AWAITING_SLOT_SELECTION');
  assert.ok(Array.isArray(result.context.slotOptions));
  assert.ok((result.context.slotOptions || []).length > 0);
  assert.ok(result.reply.includes('free slots for today and tomorrow'));
}

async function testSlotSelectionThenConfirmation() {
  const services = makeServices();
  const slotOptions: ConversationSlotOption[] = [
    {
      fieldId: 10,
      fieldName: 'Cancha 1',
      startDatetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      endDatetime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      durationMinutes: 60,
    },
  ];

  const result = await runConversationStep(
    'AWAITING_SLOT_SELECTION',
    { slotOptions },
    '1',
    services,
  );

  assert.equal(result.state, 'AWAITING_CONFIRMATION');
  assert.ok(result.context.selectedSlot);
  assert.ok(result.reply.includes('confirm this reservation'));
}

async function testConfirmationCreatesPendingReservation() {
  let createIntervalCalls = 0;
  const services = makeServices({
    reservationService: {
      getBookedIntervalsByFieldAndRange: async () => [],
      createInterval: async (payload: any) => {
        createIntervalCalls += 1;
        assert.equal(payload.status, 'PENDING');
        assert.equal(payload.source, 'WHATSAPP');
        return { id: 900, status: 'PENDING' };
      },
    },
  });

  const selectedSlot: ConversationSlotOption = {
    fieldId: 10,
    fieldName: 'Cancha 1',
    startDatetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    endDatetime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    durationMinutes: 60,
  };

  const result = await runConversationStep(
    'AWAITING_CONFIRMATION',
    { userId: 123, selectedSlot, selectedFieldTypeId: 1, selectedDurationMinutes: 60 },
    'yes',
    services,
  );

  assert.equal(createIntervalCalls, 1);
  assert.equal(result.state, 'IDLE');
  assert.equal(result.context.lastReservationStatus, 'PENDING');
  assert.ok(result.reply.includes('Reservation #900'));
}

async function testConfirmationNoKeepsSlotSelection() {
  const services = makeServices();
  const selectedSlot: ConversationSlotOption = {
    fieldId: 10,
    fieldName: 'Cancha 1',
    startDatetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    endDatetime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    durationMinutes: 60,
  };

  const result = await runConversationStep(
    'AWAITING_CONFIRMATION',
    { userId: 123, selectedSlot, slotOptions: [selectedSlot] },
    'no',
    services,
  );

  assert.equal(result.state, 'AWAITING_SLOT_SELECTION');
  assert.equal(result.context.selectedSlot, undefined);
}

async function testInvalidDurationReprompts() {
  const services = makeServices();
  const result = await runConversationStep(
    'AWAITING_DURATION',
    { selectedFieldTypeId: 1, selectedFieldTypeName: 'futbol5' },
    '8 hours',
    services,
  );

  assert.equal(result.state, 'AWAITING_DURATION');
  assert.ok(result.reply.includes('could not identify that duration'));
}

async function run() {
  const tests: Array<{ name: string; fn: () => Promise<void> }> = [
    { name: 'IDLE to field type prompt', fn: testIdleMovesToFieldTypePrompt },
    { name: 'Field type to duration', fn: testFieldTypeThenDuration },
    { name: 'Duration to slot list', fn: testDurationThenSlots },
    { name: 'Slot selection to confirmation', fn: testSlotSelectionThenConfirmation },
    { name: 'Confirmation creates PENDING reservation', fn: testConfirmationCreatesPendingReservation },
    { name: 'Negative confirmation keeps slot selection', fn: testConfirmationNoKeepsSlotSelection },
    { name: 'Invalid duration re-prompt', fn: testInvalidDurationReprompts },
  ];

  for (const test of tests) {
    await test.fn();
    console.log(`PASS ${test.name}`);
  }

  console.log(`All ${tests.length} WhatsApp conversation tests passed.`);
}

run().catch((err) => {
  console.error('WhatsApp conversation tests failed:', err);
  process.exit(1);
});
