<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { ref } from 'vue';
import ActionButton from '../ui/ActionButton.vue';
import FormField from '../ui/FormField.vue';
import StatusBadge from '../ui/StatusBadge.vue';
import { useCloseTheMonthStore } from './close-the-month.store';

// The brief lists only the lock endpoint, so the month picker and the table
// of the month's invoices in the design have nothing to show: the person
// locks each invoice by its id.
const store = useCloseTheMonthStore();
const { busy, outcome } = storeToRefs(store);
const id = ref('');

const submit = (): void => {
  const invoice = id.value.trim();
  if (invoice) void store.lock(invoice);
};
</script>

<template>
  <h1 class="text-2xl font-semibold">
    Close the month
  </h1>
  <p class="mt-2 text-text-muted">
    Lock each invoice of the month by its id. A locked invoice no longer
    changes; correct it with a credit note.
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
    <ActionButton :busy="busy">
      Lock
    </ActionButton>
  </form>
  <p
    v-if="outcome?.kind === 'locked'"
    role="status"
    class="mt-4"
  >
    Invoice {{ outcome.id }} is <StatusBadge>Locked</StatusBadge>
  </p>
  <p
    v-if="outcome?.kind === 'refused'"
    role="alert"
    class="mt-4 text-status-bug"
  >
    The invoice could not be locked: {{ outcome.reason }}
  </p>
</template>
