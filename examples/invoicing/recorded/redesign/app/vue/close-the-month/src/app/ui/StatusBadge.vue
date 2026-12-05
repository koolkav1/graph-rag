<script setup lang="ts">
/** A short label beside a value, such as an invoice's status. */
defineSlots<{ default(): unknown }>();
</script>

<template>
  <span class="rounded-pill border border-border-subtle px-2 text-sm font-semibold">
    <slot />
  </span>
</template>
