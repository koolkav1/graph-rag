<script setup lang="ts">
import { ref } from 'vue';
import ActionButton from '../ui/ActionButton.vue';
import FormField from '../ui/FormField.vue';

/** An amount to credit; hands it over when it is a positive number. */
defineProps<{ busy: boolean }>();
const emit = defineEmits<{ credit: [amount: number] }>();
// A number input's v-model gives a number, or '' while it is empty.
const amount = ref<number | string>('');

const submit = (): void => {
  const value = amount.value;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0)
    emit('credit', value);
};
</script>

<template>
  <form
    class="flex items-end gap-2"
    @submit.prevent="submit"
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
    <ActionButton :busy="busy">
      Credit
    </ActionButton>
  </form>
</template>
