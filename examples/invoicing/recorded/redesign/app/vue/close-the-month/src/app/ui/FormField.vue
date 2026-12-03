<script setup lang="ts">
/** A visible label around the control it is given. */
defineProps<{ label: string }>();
defineSlots<{ default(): unknown }>();
</script>

<template>
  <label class="flex flex-col gap-1 text-sm text-text-muted">
    {{ label }}
    <slot />
  </label>
</template>
