<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { useCheckAnInvoiceStore } from './check-an-invoice.store';
import InvoiceSummary from './InvoiceSummary.vue';
import LookupForm from './LookupForm.vue';

const store = useCheckAnInvoiceStore();
const { invoice, looking, failure } = storeToRefs(store);
</script>

<template>
  <h1 class="text-2xl font-semibold">
    Check an invoice
  </h1>
  <p class="mt-2 text-text-muted">
    Look an invoice up by its id to tell a customer where it stands.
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
  <InvoiceSummary
    v-if="invoice"
    :invoice="invoice"
  />
</template>
