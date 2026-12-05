<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import ActionButton from '../ui/ActionButton.vue';
import FormField from '../ui/FormField.vue';
import StatusBadge from '../ui/StatusBadge.vue';
import TitledPanel from '../ui/TitledPanel.vue';
import {
  positiveAmount,
  useCorrectAClosedMonth,
} from './correct-a-closed-month.store';

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id rather than shown, and CreditNoteRequest has no reason field:
// the design's reason box is left out. One action runs at a time: while
// either call runs, both buttons are disabled.
const store = useCorrectAClosedMonth();
const { busy, outcome } = storeToRefs(store);
const id = ref('');
// A number input's v-model gives a number, or '' while it is empty.
const amount = ref<number | string>('');

const lock = (): void => {
  const invoice = id.value.trim();
  if (invoice) void store.lock(invoice);
};

const credit = (): void => {
  const invoice = id.value.trim();
  const value = positiveAmount(amount.value);
  if (invoice && value !== null) void store.credit(invoice, value);
};
</script>

<template>
  <h1 class="text-2xl font-semibold">
    Correct a closed month
  </h1>
  <p class="mt-2 text-text-muted">
    An invoice in a closed month is locked and never edited: correct it with a
    credit note.
  </p>
  <div class="mt-4 max-w-xs">
    <FormField label="Invoice id">
      <input
        v-model="id"
        type="text"
        class="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
      >
    </FormField>
  </div>
  <TitledPanel title="Lock the invoice">
    <form @submit.prevent="lock">
      <ActionButton :busy="busy !== null">
        Lock
      </ActionButton>
    </form>
  </TitledPanel>
  <TitledPanel title="Issue a credit note">
    <form
      class="flex items-end gap-2"
      @submit.prevent="credit"
    >
      <FormField label="Amount">
        <input
          v-model="amount"
          type="number"
          min="0"
          step="0.01"
          class="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
        >
      </FormField>
      <ActionButton :busy="busy !== null">
        Issue credit note
      </ActionButton>
    </form>
  </TitledPanel>
  <p
    v-if="outcome?.kind === 'locked'"
    role="status"
    class="mt-4"
  >
    Invoice {{ outcome.id }} is <StatusBadge>Locked</StatusBadge>
  </p>
  <p
    v-if="outcome?.kind === 'credited'"
    role="status"
    class="mt-4"
  >
    Credit note of {{ outcome.amount.toFixed(2) }} added to invoice {{ outcome.id }}
  </p>
  <p
    v-if="outcome?.kind === 'lock-refused'"
    role="alert"
    class="mt-4 text-status-bug"
  >
    The invoice could not be locked: {{ outcome.reason }}
  </p>
  <p
    v-if="outcome?.kind === 'credit-refused'"
    role="alert"
    class="mt-4 text-status-bug"
  >
    The credit note was refused: {{ outcome.reason }}
  </p>
</template>
