<script setup lang="ts">
/** The screens' action button: submits its form, and is disabled while busy. */
withDefaults(defineProps<{ busy?: boolean }>(), { busy: false });
defineSlots<{ default(): unknown }>();
</script>

<template>
  <button
    type="submit"
    :disabled="busy"
    class="rounded-control bg-brand-primary px-3 py-1 font-semibold text-surface-panel disabled:opacity-50"
  >
    <slot />
  </button>
</template>
