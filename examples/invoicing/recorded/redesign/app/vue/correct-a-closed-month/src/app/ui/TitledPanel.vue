<script setup lang="ts">
import { useId } from 'vue';

/** A titled section of a screen; its title names it for assistive technology. */
defineProps<{ title: string }>();
defineSlots<{ default(): unknown }>();
const heading = useId();
</script>

<template>
  <section
    :aria-labelledby="heading"
    class="mt-6 flex flex-col gap-3 rounded-panel border border-border-subtle bg-surface-panel p-4"
  >
    <h2
      :id="heading"
      class="text-lg font-semibold"
    >
      {{ title }}
    </h2>
    <slot />
  </section>
</template>
