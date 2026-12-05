import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createMockApi,
  RESOLVE_A_BILLING_QUERY_API,
  type ApiClient,
  type Invoice,
} from '../api';
import {
  lookupError,
  reasonOf,
  ResolveABillingQueryStore,
} from './resolve-a-billing-query.store';

const invoice: Invoice = {
  id: 'rq-1',
  number: 'A-0201',
  customer: 'Client A',
  issuedOn: '2026-03-03',
  status: 'Paid',
  total: 150,
  lines: [{ description: 'Support plan', amount: 150 }],
};

function storeWith(overrides: Partial<ApiClient>) {
  const api = createMockApi({
    getInvoice: vi.fn(() => Promise.resolve(invoice)),
    issueCreditNote: vi.fn(() => Promise.resolve()),
    ...overrides,
  });
  TestBed.configureTestingModule({
    providers: [
      ResolveABillingQueryStore,
      { provide: RESOLVE_A_BILLING_QUERY_API, useValue: api },
    ],
  });
  return { api, store: TestBed.inject(ResolveABillingQueryStore) };
}

const refused = (status: number, title?: string) =>
  Promise.reject(new ApiError(status, 'EP', 'x', title ? { title } : undefined));

describe('reasonOf and lookupError', () => {
  it("read the backend's title, else the status", () => {
    expect(reasonOf(new ApiError(400, 'EP', 'x', { title: 'No' }))).toBe('No');
    expect(reasonOf(new ApiError(502, 'EP', 'x'))).toBe('Error 502');
    expect(reasonOf('offline')).toBe('the backend could not be reached');
    expect(lookupError(new ApiError(404, 'EP', 'x'))).toBe('No invoice with that id');
    expect(lookupError(new ApiError(500, 'EP', 'x', { title: 'Down' }))).toBe(
      'The invoice could not be looked up: Down',
    );
  });
});

describe('ResolveABillingQueryStore', () => {
  it('looks an invoice up, then credits it', async () => {
    const { api, store } = storeWith({});
    const looking = store.lookUp('rq-1');
    expect(store.loading()).toBe(true);
    await looking;
    expect(store.invoice()).toEqual(invoice);
    const crediting = store.credit(30);
    expect(store.crediting()).toBe(true);
    await crediting;
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'rq-1',
      body: { amount: 30 },
    });
    expect(store.credited()).toBe(30);
    expect(store.crediting()).toBe(false);
  });

  it('says why a look-up failed', async () => {
    const { store } = storeWith({ getInvoice: () => refused(404, 'Not Found') });
    await store.lookUp('rq-missing');
    expect(store.invoice()).toBeNull();
    expect(store.lookupError()).toBe('No invoice with that id');
  });

  it('says why a credit note was refused, and a new look-up clears it', async () => {
    const { store } = storeWith({
      issueCreditNote: () => refused(400, 'Credit note exceeds invoice total'),
    });
    await store.lookUp('rq-1');
    await store.credit(500);
    expect(store.credited()).toBeNull();
    expect(store.creditError()).toBe('Credit note exceeds invoice total');
    await store.lookUp('rq-1');
    expect(store.creditError()).toBeNull();
  });

  it('credits nothing before an invoice is shown', async () => {
    const { api, store } = storeWith({});
    await store.credit(10);
    expect(api.issueCreditNote).not.toHaveBeenCalled();
  });

  it('shows only the latest look-up', async () => {
    const answers: Record<string, (value: Invoice) => void> = {};
    const { store } = storeWith({
      getInvoice: ({ id }) => new Promise((resolve) => (answers[id] = resolve)),
    });
    const first = store.lookUp('old');
    const second = store.lookUp('new');
    answers['new']({ ...invoice, number: 'A-0002' });
    await second;
    answers['old']({ ...invoice, number: 'A-0003' });
    await first;
    expect(store.invoice()?.number).toBe('A-0002');
  });

  it('drops a credit result that arrives after another invoice is shown', async () => {
    const credits: ((outcome: Promise<void>) => void)[] = [];
    const { store } = storeWith({
      getInvoice: ({ id }) =>
        Promise.resolve({ ...invoice, id, number: id === 'rq-1' ? 'A-0002' : 'A-0003' }),
      issueCreditNote: () => new Promise((resolve) => credits.push(resolve)),
    });
    await store.lookUp('rq-1');
    const accepted = store.credit(30);
    await store.lookUp('rq-2');
    credits[0](Promise.resolve());
    await accepted;
    expect(store.invoice()?.number).toBe('A-0003');
    expect(store.credited()).toBeNull();
    expect(store.crediting()).toBe(false);

    await store.lookUp('rq-1');
    const refused = store.credit(500);
    await store.lookUp('rq-2');
    credits[1](Promise.reject(new ApiError(400, 'EP', 'x', { title: 'No' })));
    await refused;
    expect(store.creditError()).toBeNull();
  });
});
