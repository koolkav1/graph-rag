<script setup lang="ts">
import type { Invoice } from '../api';
import StatusBadge from '../ui/StatusBadge.vue';
import TitledPanel from '../ui/TitledPanel.vue';

/** The invoice a customer asks about: its lines and total, then what to do about it. */
defineProps<{ invoice: Invoice }>();
defineSlots<{ default(): unknown }>();
</script>

<template>
  <TitledPanel :title="`Invoice ${invoice.number}`">
    <p>
      {{ invoice.customer }}, issued on {{ invoice.issuedOn }}
      <StatusBadge>{{ invoice.status }}</StatusBadge>
    </p>
    <table class="w-full text-left">
      <thead class="text-text-muted">
        <tr>
          <th scope="col">
            Description
          </th>
          <th scope="col">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(line, index) in invoice.lines"
          :key="index"
          class="border-t border-border-subtle"
        >
          <td>{{ line.description }}</td>
          <td>{{ line.amount.toFixed(2) }}</td>
        </tr>
      </tbody>
    </table>
    <p class="font-semibold">
      Total <span>{{ invoice.total.toFixed(2) }}</span>
    </p>
    <slot />
  </TitledPanel>
</template>
