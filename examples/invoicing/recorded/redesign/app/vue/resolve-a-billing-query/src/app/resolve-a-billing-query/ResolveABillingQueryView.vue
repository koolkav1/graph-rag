<script setup lang="ts">
import { storeToRefs } from 'pinia';
import CreditForm from './CreditForm.vue';
import InvoiceDetails from './InvoiceDetails.vue';
import LookupForm from './LookupForm.vue';
import { useResolveABillingQueryStore } from './resolve-a-billing-query.store';

const store = useResolveABillingQueryStore();
const { invoice, looking, failure, crediting, credit } = storeToRefs(store);
</script>

<template>
  <h1 class="text-2xl font-semibold">
    Billing queries
  </h1>
  <p class="mt-2 text-text-muted">
    Find the invoice a customer asks about, then credit part or all of it.
  </p>
  <LookupForm
    :busy="looking"
    @look-up="store.lookUp"
  />
  <p
    v-if="looking"
    role="status"
    class="mt-4 text-text-muted"
  >
    Looking up the invoice
  </p>
  <p
    v-if="failure"
    role="alert"
    class="mt-4 text-status-bug"
  >
    {{ failure }}
  </p>
  <InvoiceDetails
    v-if="invoice"
    :invoice="invoice"
  >
    <CreditForm
      :busy="crediting"
      @credit="store.creditInvoice"
    />
  </InvoiceDetails>
  <p
    v-if="credit?.kind === 'credited'"
    role="status"
    class="mt-4"
  >
    Credit note of {{ credit.amount.toFixed(2) }} added to invoice {{ credit.number }}
  </p>
  <p
    v-if="credit?.kind === 'refused'"
    role="alert"
    class="mt-4 text-status-bug"
  >
    The credit note was refused: {{ credit.reason }}
  </p>
</template>
