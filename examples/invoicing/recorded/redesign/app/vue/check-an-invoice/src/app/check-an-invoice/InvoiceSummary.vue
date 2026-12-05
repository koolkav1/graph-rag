<script setup lang="ts">
import type { Invoice } from '../api';
import StatusBadge from '../ui/StatusBadge.vue';
import TitledPanel from '../ui/TitledPanel.vue';

/** What a person on the phone needs: who, the status, the date and the total. */
defineProps<{ invoice: Invoice }>();
</script>

<template>
  <TitledPanel :title="`Invoice ${invoice.number}`">
    <dl class="grid grid-cols-2 gap-2">
      <dt class="text-text-muted">
        Customer
      </dt>
      <dd>{{ invoice.customer }}</dd>
      <dt class="text-text-muted">
        Status
      </dt>
      <dd><StatusBadge>{{ invoice.status }}</StatusBadge></dd>
      <dt class="text-text-muted">
        Issued on
      </dt>
      <dd>{{ invoice.issuedOn }}</dd>
      <dt class="text-text-muted">
        Total
      </dt>
      <dd class="font-semibold">
        {{ invoice.total.toFixed(2) }}
      </dd>
    </dl>
  </TitledPanel>
</template>
