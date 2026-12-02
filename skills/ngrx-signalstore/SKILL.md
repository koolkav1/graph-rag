---
name: ngrx-signalstore
description: NgRx SignalStore (@ngrx/signals) - building a store, rxMethod for streams, withEntities for collections, providing and testing a store. Use when writing, converting or reviewing a store in an Angular app that depends on @ngrx/signals.
---

# NgRx SignalStore

Written for `@ngrx/signals` 22.0.1. When the app's `package.json` names
another major version, check each function used here against
`node_modules/@ngrx/signals` before copying an example.

Angular's own signals, `computed()` and `inject()` are in
`angular-developer`. In `apps/redesign-web`, `frontend-rules-angular`
also applies.

## A store

A store is a class made by `signalStore(...)` from features, each seeing
the members the features before it added:

```ts
import { computed, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withState,
} from '@ngrx/signals';
import { INVOICE_LIST_API, type Invoice, type InvoiceStatus } from '../api';

interface InvoiceListState {
  invoices: Invoice[];
  status: InvoiceStatus | 'all';
  loading: boolean;
  error: string | null;
}

const initialState: InvoiceListState = {
  invoices: [],
  status: 'all',
  loading: false,
  error: null,
};

export const InvoiceListStore = signalStore(
  withState(initialState),
  withComputed(({ invoices, status }) => ({
    shown: computed(() =>
      status() === 'all'
        ? invoices()
        : invoices().filter((i) => i.status === status()),
    ),
    openTotal: computed(() =>
      invoices()
        .filter((i) => i.status === 'Open')
        .reduce((sum, i) => sum + i.total, 0),
    ),
  })),
  withMethods((store, api = inject(INVOICE_LIST_API)) => ({
    show(status: InvoiceStatus | 'all'): void {
      patchState(store, { status });
    },
    async load(): Promise<void> {
      patchState(store, { loading: true, error: null });
      try {
        patchState(store, {
          invoices: await api.listInvoices(),
          loading: false,
        });
      } catch (error) {
        patchState(store, { loading: false, error: String(error) });
      }
    },
  })),
  withHooks({
    onInit(store) {
      void store.load();
    },
  }),
);
```

- `withState` holds plain, serialisable data; every key becomes a
  read-only signal (`store.invoices()`).
- `withComputed` derives values; derive anything computable rather than
  storing it.
- Change state only in `withMethods`. `patchState(store, ...)` takes
  partial objects and updater functions, applied in order. State is
  protected: outside the store's own features, `patchState` does not
  compile.
- Inject what the store calls as a default parameter of `withMethods` (or
  in `withProps`): `(store, api = inject(INVOICE_LIST_API))`. In
  `apps/redesign-web`, that is the token of the screen's own view of the
  generated API client (here the screen `invoice-list`;
  `frontend-rules-angular`, "The API client"); elsewhere, inject the app's
  own client or service.
- `withHooks({ onInit })` loads data when the store is created.
- `withDevtools('<store name>')` from `@angular-architects/ngrx-toolkit`
  shows the store in the Redux DevTools, in development builds: production
  builds swap it for the toolkit's `withDevToolsStub` (a file replacement
  does this; in `apps/redesign-web`, `frontend-rules-angular` says where).
- Members whose names start with `_` are private to the store.

## Streams: rxMethod

Use `rxMethod` when input arrives over time and older calls must be
dropped: search as you type, a filter signal. It takes a value, a signal
or an observable, and runs the pipe for each value:

```ts
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  EMPTY,
  from,
  pipe,
  switchMap,
  tap,
} from 'rxjs';

withMethods((store, api = inject(INVOICE_LIST_API)) => ({
  search: rxMethod<string>(
    pipe(
      debounceTime(300),
      distinctUntilChanged(),
      tap(() => patchState(store, { loading: true })),
      switchMap((query) =>
        from(api.searchInvoices({ query })).pipe(
          tap((invoices) => patchState(store, { invoices, loading: false })),
          catchError((error: unknown) => {
            patchState(store, { loading: false, error: String(error) });
            return EMPTY;
          }),
        ),
      ),
    ),
  ),
})),
```

`switchMap` drops the answer to an older query; `catchError` inside it
keeps the stream alive after a failure. Pass a signal in an injection
context (a constructor or a field initializer:
`constructor() { this.store.search(this.query); }`) and it runs again
whenever the signal changes, until the caller is destroyed; elsewhere,
pass `{ injector }` as the second argument. For one call per event, an
`async` method is simpler.

## Collections: withEntities

For a list the screen edits item by item, keep it as entities:

```ts
import {
  addEntity,
  setAllEntities,
  withEntities,
} from '@ngrx/signals/entities';
import {
  INVOICE_LIST_API,
  type CreditNote,
  type CreditNoteDraft,
} from '../api';

export const CreditNotesStore = signalStore(
  withEntities<CreditNote>(),
  withMethods((store, api = inject(INVOICE_LIST_API)) => ({
    async load(invoiceId: string): Promise<void> {
      patchState(
        store,
        setAllEntities(await api.listCreditNotes({ invoiceId })),
      );
    },
    async issue(draft: CreditNoteDraft): Promise<void> {
      patchState(
        store,
        addEntity(
          await api.issueCreditNote({ id: draft.invoiceId, body: draft }),
        ),
      );
    },
  })),
);
```

It adds `entities()` (an array), `entityMap()` and `ids()`; `updateEntity`
and `removeEntity` change one item. The entity needs an `id`; otherwise
give `entityConfig({ entity: type<T>(), selectId: (t) => t.number })` to
`withEntities` and to each updater. Beside other state, combine updaters
in one call: `patchState(store, setAllEntities(list), { loading: false })`.

## Where a store is provided

- A screen's store: `signalStore(...)` with no config object. The screen's
  routed component lists it in `providers: [InvoiceListStore]` and
  injects it, so each visit starts fresh and its children share one
  instance.
- State several screens share (the signed-in user, currencies):
  `signalStore({ providedIn: 'root' }, ...)`.

## Testing a store

Provide the store with a stand-in for what it injects and drive it
through its methods:

```ts
import { TestBed } from '@angular/core/testing';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';

it('loads invoices and totals the open ones', async () => {
  const api = {
    listInvoices: vi.fn().mockResolvedValue([open(120), paid(80)]),
  };
  TestBed.configureTestingModule({
    providers: [InvoiceListStore, { provide: INVOICE_LIST_API, useValue: api }],
  });
  const store = TestBed.inject(InvoiceListStore);
  await store.load();
  expect(store.openTotal()).toBe(120);

  patchState(unprotected(store), { status: 'Paid' });
  expect(store.shown()).toHaveLength(1);
});
```

- `unprotected(store)` lets a test set state directly.
- An `onInit` hook runs at `TestBed.inject`; a stand-in that resolves
  makes its call harmless.
- Test an `rxMethod` on virtual time: in `TestScheduler.run`,
  `debounceTime` and the other time operators run on virtual time. Pass an
  injector, since the test calls it outside an injection context.

```ts
import { Injector } from '@angular/core';
import { TestScheduler } from 'rxjs/testing';

it('searches once the user stops typing', async () => {
  const api = {
    listInvoices: vi.fn().mockResolvedValue([]),
    searchInvoices: vi.fn().mockResolvedValue([]),
  };
  TestBed.configureTestingModule({
    providers: [InvoiceListStore, { provide: INVOICE_LIST_API, useValue: api }],
  });
  const store = TestBed.inject(InvoiceListStore);
  const injector = TestBed.inject(Injector);
  new TestScheduler((actual, expected) => expect(actual).toEqual(expected)).run(
    ({ cold, flush }) => {
      store.search(cold('a 100ms b 400ms |', { a: 'inv', b: 'invo' }), {
        injector,
      });
      flush();
    },
  );
  await Promise.resolve();
  expect(api.searchInvoices).toHaveBeenCalledExactlyOnceWith({
    query: 'invo',
  });
});
```

## Done when

- Each store changes state only in `withMethods`.
- Each store has a spec covering every method, every computed value and
  one failed call.
- Each `rxMethod` is tested on virtual time: marble diagrams
  (`TestScheduler`), or `vi.useFakeTimers()` where the app's specs use
  them. In `apps/redesign-web`, `frontend-rules-angular` requires marble
  diagrams.
