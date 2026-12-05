<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import ActionButton from '../ui/ActionButton.vue';
import FormField from '../ui/FormField.vue';
import TitledPanel from '../ui/TitledPanel.vue';
import {
  inPlainWords,
  positiveAmount,
  useExplainARejectedCreditNote,
} from './explain-a-rejected-credit-note.store';

// The brief gives this screen only the credit-note endpoint, so it issues
// the credit note a customer asked for and explains a refusal in plain
// words; there is no endpoint to read a refused credit note.
const store = useExplainARejectedCreditNote();
const { busy, attempt } = storeToRefs(store);
const id = ref('');
// A number input's v-model gives a number, or '' while it is empty.
const amount = ref<number | string>('');

const submit = (): void => {
  const invoice = id.value.trim();
  const value = positiveAmount(amount.value);
  if (invoice && value !== null) void store.issueCreditNote(invoice, value);
};
</script>

<template>
  <h1 class="text-2xl font-semibold">
    Rejected credit notes
  </h1>
  <p class="mt-2 text-text-muted">
    Issue the credit note a customer asked for. If the backend refuses it,
    this page says why in plain words.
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
      Issue credit note
    </ActionButton>
  </form>
  <p
    v-if="attempt?.kind === 'issued'"
    role="status"
    class="mt-4"
  >
    Credit note of {{ attempt.amount.toFixed(2) }} issued against invoice {{ attempt.id }}
  </p>
  <p
    v-if="attempt?.kind === 'failed'"
    role="alert"
    class="mt-4 text-status-bug"
  >
    The credit note could not be issued: {{ attempt.reason }}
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
