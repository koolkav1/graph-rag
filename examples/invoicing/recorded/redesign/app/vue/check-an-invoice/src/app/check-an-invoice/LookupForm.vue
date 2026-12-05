<script setup lang="ts">
import { ref } from 'vue';
import ActionButton from '../ui/ActionButton.vue';
import FormField from '../ui/FormField.vue';

/** A search box for an invoice id; hands over the id, trimmed, when it is not empty. */
defineProps<{ busy: boolean }>();
const emit = defineEmits<{ lookUp: [id: string] }>();
const id = ref('');

const submit = (): void => {
  const value = id.value.trim();
  if (value) emit('lookUp', value);
};
</script>

<template>
  <form
    role="search"
    class="mt-4 flex items-end gap-2"
    @submit.prevent="submit"
  >
    <FormField label="Invoice id">
      <input
        v-model="id"
        type="search"
        class="rounded-control border border-border-subtle bg-surface-page px-2 py-1 text-text-body"
      >
    </FormField>
    <ActionButton :busy="busy">
      Look up
    </ActionButton>
  </form>
</template>
