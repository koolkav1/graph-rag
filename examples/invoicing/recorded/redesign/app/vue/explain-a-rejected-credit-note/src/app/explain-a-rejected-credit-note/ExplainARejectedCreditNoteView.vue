<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import ActionButton from '../ui/ActionButton.vue';
import FormField from '../ui/FormField.vue';
import TitledPanel from '../ui/TitledPanel.vue';
import {
  inPlainWords,
  positiveAmount,
  useExplainARejectedCreditNoteStore,
} from './explain-a-rejected-credit-note.store';

// The brief lists no read endpoint for this screen, so the invoice is named
// by its id: the person types the credit note asked for, and the screen
// tries it to learn why the backend refuses it.
const store = useExplainARejectedCreditNoteStore();
const { busy, attempt } = storeToRefs(store);
const id = ref('');
// A number input's v-model gives a number, or '' while it is empty.
const amount = ref<number | string>('');

const submit = (): void => {
  const invoice = id.value.trim();
  const value = positiveAmount(amount.value);
  if (invoice && value !== null) void store.tryCreditNote(invoice, value);
};
</script>

<template>
  <h1 class="text-2xl font-semibold">
    Rejected credit notes
  </h1>
  <p class="mt-2 text-text-muted">
    Enter the credit note a customer asked for to see why it did not go
    through.
  </p>
  <form
    class="mt-4 flex items-end gap-2"
    @submit.prevent="submit"
  >
    <FormField label="Invoice id">
      <input
        v-model="id"
        type="text"
        class="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
      >
    </FormField>
    <FormField label="Amount">
      <input
        v-model="amount"
        type="number"
        min="0"
        step="0.01"
        class="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
      >
    </FormField>
    <ActionButton :busy="busy">
      Try the credit note
    </ActionButton>
  </form>
  <p
    v-if="attempt?.kind === 'accepted'"
    role="status"
    class="mt-4"
  >
    The credit note went through, so there is nothing to explain.
  </p>
  <TitledPanel
    v-if="attempt?.kind === 'refused'"
    title="Why the credit note was refused"
  >
    <p>Invoice {{ attempt.id }}, credit note of {{ attempt.amount.toFixed(2) }}</p>
    <p class="font-semibold">
      {{ inPlainWords(attempt.reason) }}
    </p>
    <p class="text-text-muted">
      The backend said: {{ attempt.reason }}
    </p>
  </TitledPanel>
</template>
