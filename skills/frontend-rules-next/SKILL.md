---
name: frontend-rules-next
description: Rules for the Next.js redesign app in apps/redesign-web - where pages, server data and the API client live, Server Components with "use cache", specs and marble tests, and which rules lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework next.
---

# Next.js rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `next`. Everywhere else, the existing frontend
included, the code's own conventions hold.

They add to `next-dev-loop`, `next-cache-components-adoption` and
`next-bundle-optimizer`. Inside `apps/redesign-web` this skill wins where
they differ:

- They run `next dev`, `next build`, `next analyze`, `next upgrade` and
  codemods, and install tools and skills (`agent-browser`,
  `npx skills add`). This is an Nx workspace, and tools, skills and
  packages are a person's change: check with the commands under "Done
  when", and report what you need.
- `next-cache-components-adoption` keeps `fetch` and `unstable_cache`
  caching. Here a page's data comes from the API client inside
  `"use cache"` functions (rules 1 and 2).
- Their extra browser and Playwright checks: the smoke test under "Done
  when" is the browser check here.

## Where code lives

| Path                                           | Holds                                                                                                                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`                            | One route segment per approved screen, named by its key in `redesign/screens/decision.json`: `page.tsx`, its components, `data.ts` for its cached reads, `actions.ts`, specs |
| `src/app/screens.ts`                           | The navigation: one entry per approved screen                                                                                                                                |
| `src/app/ui/`                                  | Reusable components: generic, styled with tokens, content passed as `children`                                                                                               |
| `src/app/api/`                                 | The typed API client, entered through `index.ts`, never a route segment (no `route.ts` or `page.tsx` there). Code generated for a transport is in `src/app/api/generated/`   |
| `src/redesign-env.ts`                          | Build-time settings, rewritten before every build and gitignored; read it                                                                                                    |
| `src/app/layout.tsx` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner                                                                                        |

The layout is advice, except where a rule below names a lint id. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation.
`advice` means no tool fails: check it yourself before you finish. The
kit's lint block sets `noInlineConfig`, so an `eslint-disable` comment is
ignored: fix the code.

1. **Pages, actions and components reach the backend through the API
   client**, by importing `src/app/api/index.ts`. Only `src/app/api/` uses
   a transport.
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
   - When `src/app/api/` is missing, or lacks an endpoint a page needs,
     stop and report it. The client is generated from the inventory's
     types, never written by hand.
2. **Server Components with `"use cache"`**: a page's reads are async
   functions in `<screen>/data.ts` that start with `"use cache"`, set
   `cacheLife` and `cacheTag`, and call the API client; the page awaits
   them inside `Suspense`. Writes are Server Actions in
   `<screen>/actions.ts` that call the API client, then `updateTag` for
   the tags they changed (`next/cache`, Next.js 16).
   Client Components (`'use client'`) get data as props and keep only UI
   state in React state (advice). A client data library (TanStack Query,
   SWR, Redux, Zustand and the like): lint: `no-restricted-imports`.
3. **Function components and hooks**: a class component fails: lint:
   `no-restricted-syntax`; hooks follow the rules of hooks: lint:
   `react-hooks/rules-of-hooks`.
4. **TypeScript only**: the app is `.ts` and `.tsx` files: lint:
   `no-restricted-syntax`.
5. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`) and lint: `no-warning-comments`
   (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`).
6. **At most 200 lines per file**, blank lines and comments not counted:
   lint: `max-lines`. Specs and `src/app/api/` are exempt. A page that
   grows splits into components in its segment.
7. **RxJS only for client streams** (typeahead, live updates), inside a
   Client Component's hook (advice).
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
   `graph-rag-kit/ui-projection`. They know no page, action or API client
   (advice).
10. **A spec beside every unit**: each page, component, data or action
    file and other file with behaviour has `<name>.spec.ts(x)` next to it:
    lint: `graph-rag-kit/spec-file`. Specs run on Vitest with React
    Testing Library; a stand-in replaces the API client
    (`vi.mock('../api')`).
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

12. **Loading, empty and error states** for every read a page makes:
    `loading.tsx`, an empty message, `error.tsx` (advice).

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
