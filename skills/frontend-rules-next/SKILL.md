---
name: frontend-rules-next
description: Rules for the Next.js redesign app in apps/redesign-web, and which of them lint enforces. Use when writing, converting or reviewing code in apps/redesign-web while kit-install.json records redesignWeb.framework next.
---

# Next.js rules for apps/redesign-web

These rules hold in `apps/redesign-web` when `kit-install.json` records
`redesignWeb.framework` as `next`. Everywhere else, the existing frontend
included, the code's own conventions hold.

They add to `next-dev-loop`, `next-cache-components-adoption` and
`next-bundle-optimizer`. Inside `apps/redesign-web` this skill wins where
they differ:

- They run `next dev` and `next build`; here use
  `npx nx run redesign-web:dev` and `npx nx run redesign-web:build`.
- Upgrading Next.js, codemods, `next analyze`, and installing tools and
  skills (`agent-browser`, `npx skills add`) are a person's change: report
  what you need.
- `next-dev-loop` checks pages in a browser through `agent-browser`; here
  the browser check is `npx nx run redesign-web-e2e:e2e`.
- `next-cache-components-adoption` keeps `fetch` and `unstable_cache`
  caching. Here a page's data comes from the API client inside
  `"use cache"` functions (rules 1 and 2).

## Where code lives

| Path                                           | Holds                                                                                                                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/<screen>/`                            | One route segment per approved screen, named by its key in `redesign/screens/decision.json`: `page.tsx`, its components, `data.ts` for its cached reads, `actions.ts`, specs |
| `src/app/screens.ts`                           | The navigation: one entry per approved screen                                                                                                                                |
| `src/app/ui/`                                  | Reusable components that take content through `children` (rule 9)                                                                                                            |
| `src/app/mock-api/`                            | The route acceptance tests send the mock's answers to (`route.ts`, its spec); not a screen. Written by `api-client`, never by hand                                           |
| `src/app/api/`                                 | The typed API client, entered through `index.ts`, never a route segment (no `route.ts` or `page.tsx` there). Written by `api-client`, never by hand (see "The API client")   |
| `src/app/preview/`                             | The chat designs preview, served at `/preview/chat` when `REDESIGN_PREVIEW_CHAT` is true; not a screen. Written by `chat-preview`, never by hand                             |
| `src/redesign-env.ts`                          | Build-time settings, rewritten before every build and gitignored; read it                                                                                                    |
| `src/app/layout.tsx` and the other shell files | The app shell, the team's to change: navigation, light/dark toggle, disclaimer banner, and the one stylesheet import                                                         |

The layout is advice, except where a rule below names a lint id, and
except that `npx --no kit-tools ci` (`check-conversion`) fails a folder
of `src/app/` that is neither an approved screen nor `api`, `ui`,
`mock-api` or `preview`, and a converted screen without its entry file or route. The API
client's methods return Promises of the inventory's types, whatever the
transport (mock, REST or gRPC).

## Rules

`lint: <id>` means `npx nx run redesign-web:lint` fails on a violation;
`advice` means no tool checks it. The kit's lint block sets
`noInlineConfig`, so an `eslint-disable` comment is ignored: fix the code.

1. **Pages, actions and components reach the backend through the API
   client**, by importing `src/app/api/index.ts`. Only `src/app/api/` uses
   a transport.
   - An HTTP, realtime, Node network (`node:https`, `undici`) or gRPC
     package, a generated stub (`*_pb`, `*_connect`, `*_connectquery`,
     `*ServiceClientPb`, `*.client`, `*.pb`), or a file inside
     `src/app/api/` other than its entry: lint: `no-restricted-imports`.
     The kit's block in `eslint.config.mjs` has the exact list.
   - The network globals (`fetch`, `XMLHttpRequest`, `WebSocket`,
     `EventSource`, `WebTransport`): lint: `no-restricted-globals`. A member
     with one of those names or `sendBeacon` on any object, a declaration
     or import with one of those names, `require()`, `import()` of a
     package and an `import('…')` type: lint: `no-restricted-syntax`. Name
     your own functions for what they do (`loadInvoices`): one called
     `fetch` fails lint.
   - Inside `src/app/api/`: no JSX, no route segment, no re-export of a
     transport or of `generated/`: lint: `no-restricted-syntax`.
   - When `src/app/api/` is missing, or lacks an endpoint a page needs,
     stop and report it. `npx --no kit-tools api-client` generates it
     from the inventory's types (see "The API client"); nobody writes it
     by hand.
2. **Server Components with `"use cache"`**: a page's reads are async
   functions in `<screen>/data.ts` that start with `"use cache"`, set
   `cacheLife` and `cacheTag`, and call the API client; the page awaits
   them inside `Suspense`. Writes are Server Actions in
   `<screen>/actions.ts` that call the API client, then `updateTag` for
   the tags they changed (`next/cache`, Next.js 16). Client Components
   (`'use client'`) get data as props, or from a Server Action, and keep
   only UI state in React state (advice). A client data library
   (TanStack Query, SWR, Redux, Zustand and the like): lint:
   `no-restricted-imports`.
3. **Function components and hooks**: a class component fails, except an
   error boundary named `<Name>ErrorBoundary`; React's names are imported
   as they are: lint: `no-restricted-syntax`. Hooks follow the rules of
   hooks: lint: `react-hooks/rules-of-hooks`.
4. **TypeScript under `src/`**: the app is `.ts` and `.tsx` files there;
   any other script, or code outside `src/` (a root `lib/` or
   `components/` folder), fails lint: `no-restricted-syntax`.
5. **Every value is typed**, with `unknown` where the type is not known:
   lint: `no-restricted-syntax` (`any`) and lint: `no-warning-comments`
   (`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, in any comment form).
6. **At most 200 lines per file**, blank lines and comments not counted:
   lint: `max-lines`. Specs and `src/app/api/` are exempt. A page that
   grows splits into components in its segment.
7. **No RxJS**: this app does not install it, and streams are a person's
   change: report the need (advice).
8. **Style with theme tokens as Tailwind classes** (`tailwind-v4-tokens`
   has the tokens).
   - A colour outside the theme, or any unknown class: lint:
     `better-tailwindcss/no-unknown-classes`; conflicting, duplicate or
     deprecated classes: lint: `better-tailwindcss/no-conflicting-classes`,
     lint: `better-tailwindcss/no-duplicate-classes`, lint:
     `better-tailwindcss/no-deprecated-classes`.
   - An arbitrary value (`[...]`, `(...)`): lint:
     `better-tailwindcss/no-restricted-classes`, and in a string in code:
     lint: `no-restricted-syntax`.
   - A `style` prop (also spread, or through `createElement`), or writing
     `element.style`: lint: `no-restricted-syntax`; a stylesheet import
     outside `src/app/layout.tsx`, a CSS module included: lint:
     `no-restricted-imports`.
   - Fonts, radii and shadows from the tokens: advice.
9. **Reusable components in `src/app/ui/` take content through
   `children`**: lint: `graph-rag-kit/ui-projection`. A component with
   nothing to pass through (a spinner, an input) lives in the segment that
   uses it. They depend only on their props and children (advice).
10. **A spec beside every unit**: each file with a function or a class
    (arrow functions included) has `<name>.spec.ts(x)` next to it, and the
    spec has a test with an assertion: lint: `graph-rag-kit/spec-file`.
    Specs run on Vitest with React Testing Library, with stand-ins for the
    API client and for `next/cache` (`vi.mock('next/cache')`: outside
    Next.js, `cacheLife`, `cacheTag` and `updateTag` throw). Render an
    async Server Component by awaiting it first:
    `render(await InvoicesPage())`. Each spec drives its unit through its
    public surface: every prop, and the loading, empty and error states it
    shows (advice).
11. **Loading, empty and error states** for every read a page makes:
    `loading.tsx`, an empty message, `error.tsx` (advice).
12. **Text, never raw HTML**: no `dangerouslySetInnerHTML` or `srcDoc`,
    no `innerHTML` or `insertAdjacentHTML` in code: answers carry what users
    typed. Lint: `no-restricted-syntax`. The chat designs preview in
    `src/app/preview/` and the root layout's theme script
    (`APPLY_STORED_THEME`) are the kit's and the only exceptions; never
    import from the preview (lint refuses it).

## The API client

`npx --no kit-tools api-client` writes `src/app/api/` from the endpoints
`redesign/screens/brief.json` names and their request and response shapes
in the inventory; `npx --no kit-tools ci` (`check-api-client`) fails when
a file there is edited, added or removed. Its `index.ts` exports:

- One view per screen of the brief, holding only the methods of that
  screen's endpoints: `checkAnInvoiceApi` for the screen
  `check-an-invoice`. A page's `data.ts` and its Server Actions call it,
  on the server; Client Components get its data as props. A screen's code
  imports only its own view, `ApiError` and types (`import type`), and
  nothing else in the app imports any of it: lint:
  `graph-rag-kit/screen-api`.
- `api`, the whole client the views call through; only specs use it.
- `ApiClient`: one method per endpoint, named after its action
  (`getInvoice`), taking one object of its parameters and, for a request
  body, `body`; it returns a Promise of the response type. Each method's
  comment names its verb, route and endpoint id.
- The request and response types (`Invoice`, `InvoiceStatus`).
- `ApiError`, which a refused call rejects with: `status`, `endpoint` and
  the answer's `body`.
- `createMockApi(overrides)`: the mock, with stand-ins for the methods
  given. Each method of the mock answers with the same sample every time.

The app gets the mock until a person sets `REDESIGN_API_URL` (in `.env`)
to a backend's URL, an absolute one, since the server calls it.

In a spec, replace one method with `vi.spyOn(checkAnInvoiceApi,
'getInvoice').mockResolvedValue(invoice)`, and call `vi.restoreAllMocks()`
after each test; `createMockApi()` gives sample values to start from.

A method that is not in a screen's view means the brief does not name
its endpoint for that screen, or the inventory lacks the endpoint or its shapes (`api-client` lists the
endpoints it left out): stop and report it (rule 1).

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
- `npx nx run redesign-web-e2e:e2e` passes (once per machine:
  `npx playwright install chromium`).
- `npx --no kit-tools ci` reports `ok    check-redesign-web`,
  `ok    check-api-client`, `ok    check-chat-preview` and
  `ok    check-conversion`.
- Every advice rule above holds in the files you changed.
