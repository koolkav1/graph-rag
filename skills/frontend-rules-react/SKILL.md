---
name: frontend-rules-react
description: Rules for the React redesign app in apps/redesign-web - where screens, hooks and the API client live, TanStack Query for server data, specs and marble tests, and which rules lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework react.
---

# React rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `react`. Everywhere else, the existing frontend
included, the code's own conventions hold.

They add to `vercel-react-best-practices`, `vercel-composition-patterns`
and `web-design-guidelines`. Inside `apps/redesign-web` this skill wins
where they differ:

- They fetch with SWR, `useSWRSubscription`, module-level `fetch` or a
  database client. Here screens get server data through TanStack Query
  hooks over the API client (rules 1 and 2).
- They suggest packages (`better-all`, `nuqs`, `virtua`, `lru-cache`).
  Packages are a person's change: use what the app has, and report the
  need.
- Their examples style with `style={{ }}`, CSS files and raw CSS
  properties. Here rule 8 replaces that.
- They use `next/dynamic`. This app is Vite and React Router: lazy screens
  use `React.lazy`.
- `vercel-composition-patterns` allows render props for passing data to a
  child. Reusable components in `src/app/ui/` take content as `children`
  (rule 9).
- Commands: this is an Nx workspace; check with the commands under "Done
  when".

`redesignWeb.state` in `kit-install.json` is `tanstack-query` or `none`
(see "State").

## Where code lives

| Path                                        | Holds                                                                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`                         | One folder per approved screen, named by its key in `redesign/screens/decision.json`: `<screen>.tsx`, child components, `use-<screen>.ts` for its data, specs |
| `src/app/ui/`                               | Reusable components: generic, styled with tokens, content passed as `children`                                                                                |
| `src/app/api/`                              | The typed API client, entered through `index.ts`. Code generated for a transport is in `src/app/api/generated/`                                               |
| `src/app/routes.tsx`                        | One route per approved screen, at `/<screen>`, lazy with `React.lazy`, with a `title` so it shows in the navigation                                           |
| `src/main.tsx`                              | Providers (`QueryClientProvider`, the router)                                                                                                                 |
| `src/redesign-env.ts`                       | Build-time settings, rewritten before every build and gitignored; read it                                                                                     |
| `src/app/app.tsx` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner                                                                         |

The layout is advice, except where a rule below names a lint id. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation.
`advice` means no tool fails: check it yourself before you finish. The
kit's lint block sets `noInlineConfig`, so an `eslint-disable` comment is
ignored: fix the code.

1. **Screens and hooks reach the backend through the API client**, by
   importing `src/app/api/index.ts`. Only `src/app/api/` uses a transport.
   - An HTTP, realtime or gRPC package, a generated stub (`*_pb`,
     `*_connect`, `*_connectquery`, `*ServiceClientPb`, `*.client`,
     `*.pb`), or a file inside `src/app/api/` other than its entry: lint:
     `no-restricted-imports`. The kit's block in `eslint.config.mjs` has
     the exact list.
   - The network globals (`fetch`, `XMLHttpRequest`, `WebSocket`,
     `EventSource`, `WebTransport`): lint: `no-restricted-globals`. A member
     with one of those names or `sendBeacon`, on any object, a declaration
     with one of those names, `require()`, `import()` of a package and an
     `import('…')` type: lint: `no-restricted-syntax`. So name no function
     of your own `fetch`.
   - Inside `src/app/api/`: no JSX, and no re-export of a transport: lint:
     `no-restricted-syntax`.
   - When `src/app/api/` is missing, or lacks an endpoint a screen needs,
     stop and report it. The client is generated from the inventory's
     types, never written by hand.
2. **Server data goes through TanStack Query** (under `tanstack-query`): a
   screen's `use-<screen>.ts` calls `useQuery({ queryKey, queryFn: () =>
api.listInvoices() })` and `useMutation` over the API client (advice).
   Other state libraries (Redux, Zustand, MobX, Jotai, SWR and the like):
   lint: `no-restricted-imports`. Everything else is React state.
3. **Function components and hooks**: a class component fails: lint:
   `no-restricted-syntax`; hooks follow the rules of hooks: lint:
   `react-hooks/rules-of-hooks`.
4. **TypeScript only**: the app is `.ts` and `.tsx` files: lint:
   `no-restricted-syntax`.
5. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`) and lint: `no-warning-comments`
   (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`).
6. **At most 200 lines per file**, blank lines and comments not counted:
   lint: `max-lines`. Specs and `src/app/api/` are exempt. A screen that
   grows splits into child components and hooks in its folder.
7. **RxJS only for streams** (typeahead, live updates), inside a hook; the
   component reads plain values. Prefer React state and TanStack Query
   (advice).
8. **Style with theme tokens as Tailwind classes** (`tailwind-v4-tokens`
   has the tokens).
   - A colour outside the theme, or any unknown class: lint:
     `better-tailwindcss/no-unknown-classes`.
   - An arbitrary value (`[...]`, `(...)`): lint:
     `better-tailwindcss/no-restricted-classes`, and in a string in code:
     lint: `no-restricted-syntax`.
   - A `style` prop: lint: `no-restricted-syntax`; a CSS module: lint:
     `no-restricted-imports`.
   - Fonts, radii and shadows from the tokens: advice.
9. **Reusable components in `src/app/ui/` are generic**: data comes in
   through props, content as `children`: lint:
   `graph-rag-kit/ui-projection`. They know no screen, hook or API client;
   `vercel-composition-patterns` has the patterns (advice).
10. **A spec beside every unit**: each component, hook or other file with
    behaviour has `<name>.spec.ts(x)` next to it: lint:
    `graph-rag-kit/spec-file`. Specs run on Vitest with React Testing
    Library; a stand-in replaces the API client.
11. **Marble tests for RxJS streams**: the spec of a file that uses RxJS
    operators tests them with `TestScheduler` from `rxjs/testing`: lint:
    `graph-rag-kit/marble-tests`.

    ```ts
    const scheduler = new TestScheduler((actual, expected) =>
      expect(actual).toEqual(expected),
    );
    scheduler.run(({ cold, expectObservable }) => {
      expectObservable(cold('a-b|').pipe(map((n) => n * 2))).toBe('a-b|', {
        a: 2,
        b: 4,
      });
    });
    ```

12. **Loading, empty and error states** for every query a screen makes
    (advice).

## State

- `tanstack-query`: rule 2. The `QueryClient` is provided in
  `src/main.tsx`.
- `none`: React state and context only, and `@tanstack/react-query` fails
  lint. `use-<screen>.ts` holds the screen's data with `useState` and an
  effect (or `use()` of a promise under `Suspense`) that calls the API
  client.

Everything else in this skill holds for both.

## The lint configuration

`apps/redesign-web/eslint.config.mjs` ends with the kit's block, between
its `graph-rag kit` marker comments. The block belongs to the kit:
`npx --no kit-tools ci` (`check-redesign-web`) fails when it is edited,
moved, followed by another entry, or not in effect. Add the team's own
rules in entries before it; for every rule the block sets, its setting
replaces the team's. A person puts the block back with
`npx nx g @graph-rag-kit/nx:redesign-web`.

## Done when

- `npx nx run-many -t build lint test -p redesign-web` passes.
- `npx nx run redesign-web-e2e:e2e` passes.
- `npx --no kit-tools ci` reports `ok    check-redesign-web`.
- Every advice rule above holds in the files you changed.
