import { WhatsAppConversationState } from '../../../domain/whatsapp/WhatsAppConversationRepository';
import {
  formatDuration,
  formatSlotLine,
  isAffirmative,
  isNegative,
  isResetCommand,
  normalizeComparable,
  normalizeText,
  parseDurationFromText,
  parseNumericSelection,
} from './whatsappFormatting';
import { buildSlotOptions, calculateFinalPriceForSlot, getDurationOptions, getFieldTypeOptions } from './whatsappSlotService';
import { ConversationContext, ConversationSlotOption, ConversationStepResult } from './whatsappConversationTypes';

function buildFieldTypePrompt(fieldTypes: Array<{ id: number; name: string }>): string {
  if (!fieldTypes.length) {
    return 'No field types are configured yet. Please contact the administrator.';
  }

  const lines = fieldTypes.map((item, index) => `${index + 1}. ${item.name}`);
  return `Hi! What type of field do you want?\n${lines.join('\n')}\nReply with the number or name.`;
}

function selectFieldType(input: string, fieldTypes: Array<{ id: number; name: string }>): { id: number; name: string } | null {
  if (!fieldTypes.length) return null;

  const numericSelection = parseNumericSelection(input);
  if (numericSelection && numericSelection >= 1 && numericSelection <= fieldTypes.length) {
    return fieldTypes[numericSelection - 1];
  }

  const comparableInput = normalizeComparable(input);
  if (!comparableInput) return null;

  const exact = fieldTypes.find((item) => normalizeComparable(item.name) === comparableInput);
  if (exact) return exact;

  return fieldTypes.find((item) => normalizeComparable(item.name).includes(comparableInput)) || null;
}

function buildDurationPrompt(fieldTypeName: string, durations: number[]): string {
  if (!durations.length) {
    return `There are no durations configured for ${fieldTypeName}. Please choose another field type.`;
  }

  const lines = durations.map((duration, index) => `${index + 1}. ${formatDuration(duration)}`);
  return `Great, you selected ${fieldTypeName}. What duration do you prefer?\n${lines.join('\n')}\nReply with the number or duration.\n\nTo go back to the first step type "menu"`;
}

function selectDuration(input: string, durations: number[]): number | null {
  if (!durations.length) return null;

  const numericSelection = parseNumericSelection(input);
  if (numericSelection && numericSelection >= 1 && numericSelection <= durations.length) {
    return durations[numericSelection - 1];
  }

  const parsedDuration = parseDurationFromText(input);
  if (!parsedDuration) return null;

  return durations.includes(parsedDuration) ? parsedDuration : null;
}

function buildSlotSelectionPrompt(slotOptions: ConversationSlotOption[], timeZone?: string): string {
  if (!slotOptions.length) {
    return 'I could not find free slots for today and tomorrow with that duration. Please choose another duration.';
  }

  const lines = slotOptions.map((slot, index) => formatSlotLine(slot, index, timeZone));
  return `These are the free slots for today and tomorrow:\n${lines.join('\n')}\nReply with the slot number.\n\nTo go back to the first step type "menu"`;
}

function selectSlotOption(input: string, slotOptions: ConversationSlotOption[]): ConversationSlotOption | null {
  const numericSelection = parseNumericSelection(input);
  if (!numericSelection || numericSelection < 1 || numericSelection > slotOptions.length) {
    return null;
  }

  return slotOptions[numericSelection - 1];
}

function buildConfirmationPrompt(slot: ConversationSlotOption, timeZone?: string): string {
  return `Do you want to confirm this reservation?\n${formatSlotLine(slot, 0, timeZone).replace(/^1\.\s*/, '')}\nReply YES or NO.\n\nTo go back to the first step type "menu"`;
}

export async function runConversationStep(
  currentState: WhatsAppConversationState,
  currentContext: ConversationContext,
  inputText: string,
  services: any,
  timeZone = 'UTC',
): Promise<ConversationStepResult> {
  const cleanedInput = normalizeText(inputText);
  const wantsToReset = isResetCommand(cleanedInput);

  if (wantsToReset || (!cleanedInput && currentState === 'IDLE')) {
    const fieldTypes = await getFieldTypeOptions(services);
    return {
      state: 'AWAITING_FIELD_TYPE',
      context: {
        ...currentContext,
        selectedFieldTypeId: undefined,
        selectedFieldTypeName: undefined,
        selectedDurationMinutes: undefined,
        slotOptions: undefined,
        selectedSlot: undefined,
      },
      reply: buildFieldTypePrompt(fieldTypes),
    };
  }

  if (!cleanedInput) {
    return {
      state: currentState,
      context: currentContext,
      reply: 'Please send a text response so I can continue with your reservation.',
    };
  }

  if (currentState === 'IDLE') {
    const fieldTypes = await getFieldTypeOptions(services);
    return {
      state: 'AWAITING_FIELD_TYPE',
      context: {
        ...currentContext,
        selectedFieldTypeId: undefined,
        selectedFieldTypeName: undefined,
        selectedDurationMinutes: undefined,
        slotOptions: undefined,
        selectedSlot: undefined,
      },
      reply: buildFieldTypePrompt(fieldTypes),
    };
  }

  if (currentState === 'AWAITING_FIELD_TYPE') {
    const fieldTypes = await getFieldTypeOptions(services);
    const selection = selectFieldType(cleanedInput, fieldTypes);
    if (!selection) {
      return {
        state: 'AWAITING_FIELD_TYPE',
        context: currentContext,
        reply: `I could not identify that field type.\n${buildFieldTypePrompt(fieldTypes)}`,
      };
    }

    const durations = await getDurationOptions(services, selection.id);
    return {
      state: durations.length ? 'AWAITING_DURATION' : 'AWAITING_FIELD_TYPE',
      context: {
        ...currentContext,
        selectedFieldTypeId: selection.id,
        selectedFieldTypeName: selection.name,
        selectedDurationMinutes: undefined,
        slotOptions: undefined,
        selectedSlot: undefined,
      },
      reply: buildDurationPrompt(selection.name, durations),
    };
  }

  if (currentState === 'AWAITING_DURATION') {
    const fieldTypeId = Number(currentContext.selectedFieldTypeId);
    const fieldTypeName = String(currentContext.selectedFieldTypeName || 'selected field');

    if (!Number.isFinite(fieldTypeId) || fieldTypeId <= 0) {
      const fieldTypes = await getFieldTypeOptions(services);
      return {
        state: 'AWAITING_FIELD_TYPE',
        context: {
          ...currentContext,
          selectedFieldTypeId: undefined,
          selectedFieldTypeName: undefined,
          selectedDurationMinutes: undefined,
          slotOptions: undefined,
          selectedSlot: undefined,
        },
        reply: `Let's start again.\n${buildFieldTypePrompt(fieldTypes)}`,
      };
    }

    const durations = await getDurationOptions(services, fieldTypeId);
    const selectedDuration = selectDuration(cleanedInput, durations);
    if (!selectedDuration) {
      return {
        state: 'AWAITING_DURATION',
        context: currentContext,
        reply: `I could not identify that duration.\n${buildDurationPrompt(fieldTypeName, durations)}`,
      };
    }

    const slotOptions = await buildSlotOptions(services, fieldTypeId, selectedDuration, timeZone);
    if (!slotOptions.length) {
      return {
        state: 'AWAITING_DURATION',
        context: {
          ...currentContext,
          selectedDurationMinutes: selectedDuration,
          slotOptions: undefined,
          selectedSlot: undefined,
        },
        reply: 'No free slots were found for today and tomorrow with that duration. Please choose another duration.',
      };
    }

    return {
      state: 'AWAITING_SLOT_SELECTION',
      context: {
        ...currentContext,
        selectedDurationMinutes: selectedDuration,
        slotOptions,
        selectedSlot: undefined,
      },
      reply: buildSlotSelectionPrompt(slotOptions, timeZone),
    };
  }

  if (currentState === 'AWAITING_SLOT_SELECTION') {
    const slotOptions = Array.isArray(currentContext.slotOptions) ? currentContext.slotOptions : [];
    const selectedSlot = selectSlotOption(cleanedInput, slotOptions);

    if (!selectedSlot) {
      return {
        state: 'AWAITING_SLOT_SELECTION',
        context: currentContext,
        reply: `I could not identify that slot.\n${buildSlotSelectionPrompt(slotOptions, timeZone)}`,
      };
    }

    return {
      state: 'AWAITING_CONFIRMATION',
      context: {
        ...currentContext,
        selectedSlot,
      },
      reply: buildConfirmationPrompt(selectedSlot, timeZone),
    };
  }

  if (currentState === 'AWAITING_CONFIRMATION') {
    const selectedSlot = currentContext.selectedSlot;
    const userId = Number(currentContext.userId);
    const bookingEnabled = currentContext.bookingEnabled !== false;

    if (!selectedSlot || !Number.isFinite(userId) || userId <= 0) {
      const fieldTypes = await getFieldTypeOptions(services);
      return {
        state: 'AWAITING_FIELD_TYPE',
        context: {
          ...currentContext,
          selectedFieldTypeId: undefined,
          selectedFieldTypeName: undefined,
          selectedDurationMinutes: undefined,
          slotOptions: undefined,
          selectedSlot: undefined,
        },
        reply: `The reservation context expired.\n${buildFieldTypePrompt(fieldTypes)}`,
      };
    }

    if (isNegative(cleanedInput)) {
      const slotOptions = Array.isArray(currentContext.slotOptions) ? currentContext.slotOptions : [];
      return {
        state: 'AWAITING_SLOT_SELECTION',
        context: {
          ...currentContext,
          selectedSlot: undefined,
        },
        reply: `No problem. Please choose another slot.\n${buildSlotSelectionPrompt(slotOptions, timeZone)}`,
      };
    }

    if (!isAffirmative(cleanedInput)) {
      return {
        state: 'AWAITING_CONFIRMATION',
        context: currentContext,
        reply: 'Please reply YES to confirm or NO to pick another slot.',
      };
    }

    if (!bookingEnabled) {
      return {
        state: 'IDLE',
        context: {
          ...currentContext,
          selectedFieldTypeId: undefined,
          selectedFieldTypeName: undefined,
          selectedDurationMinutes: undefined,
          slotOptions: undefined,
          selectedSlot: undefined,
          lastReservationId: null,
          lastReservationStatus: 'SIMULATED',
        },
        reply: 'Dry-run mode is active for this tenant. This reservation was simulated and not saved yet.',
      };
    }

    try {
      const finalPrice = await calculateFinalPriceForSlot(services, selectedSlot, timeZone);
      const reservation = await services.reservationService.createInterval({
        user_id: userId,
        field_id: selectedSlot.fieldId,
        start_datetime: selectedSlot.startDatetime,
        end_datetime: selectedSlot.endDatetime,
        final_price: finalPrice,
        status: 'PENDING',
        source: 'WHATSAPP',
      });

      return {
        state: 'IDLE',
        context: {
          ...currentContext,
          selectedFieldTypeId: undefined,
          selectedFieldTypeName: undefined,
          selectedDurationMinutes: undefined,
          slotOptions: undefined,
          selectedSlot: undefined,
          lastReservationId: reservation?.id || null,
          lastReservationStatus: reservation?.status || 'PENDING',
        },
        reply: `Your reservation has been confirmed with status PENDING. Reservation #${reservation?.id || 'created'}.`,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Could not create reservation';
      const fieldTypeId = Number(currentContext.selectedFieldTypeId);
      const duration = Number(currentContext.selectedDurationMinutes);

      if (Number.isFinite(fieldTypeId) && fieldTypeId > 0 && Number.isFinite(duration) && duration > 0) {
        const refreshedSlots = await buildSlotOptions(services, fieldTypeId, duration, timeZone);
        if (refreshedSlots.length) {
          return {
            state: 'AWAITING_SLOT_SELECTION',
            context: {
              ...currentContext,
              slotOptions: refreshedSlots,
              selectedSlot: undefined,
            },
            reply: `That slot is no longer available (${reason}). Please choose another slot.\n${buildSlotSelectionPrompt(refreshedSlots, timeZone)}`,
          };
        }
      }

      return {
        state: 'AWAITING_DURATION',
        context: {
          ...currentContext,
          slotOptions: undefined,
          selectedSlot: undefined,
        },
        reply: `I could not confirm that slot (${reason}). Please choose a duration again.`,
      };
    }
  }

  const fieldTypes = await getFieldTypeOptions(services);
  return {
    state: 'AWAITING_FIELD_TYPE',
    context: {
      ...currentContext,
      selectedFieldTypeId: undefined,
      selectedFieldTypeName: undefined,
      selectedDurationMinutes: undefined,
      slotOptions: undefined,
      selectedSlot: undefined,
    },
    reply: `Let's start again.\n${buildFieldTypePrompt(fieldTypes)}`,
  };
}
