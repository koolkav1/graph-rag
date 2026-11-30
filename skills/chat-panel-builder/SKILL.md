---
name: chat-panel-builder
description: Builds the Phase 6 chat panel into a clone of the existing frontend, in that app's own conventions (framework version, state, styling, component patterns), from the normalized Phase 5.5 designs and the kit's chat client. A script checks every file it writes. Use when the Phase 6 chat prompt hands you a scaffolded clone and the conventions file.
---

# Chat panel builder

You write the chat panel into the existing frontend, so it looks and reads
like the rest of that app. The kit has already: detected the app's
conventions (`redesign/conventions/<repo>.json`), cloned the app at the
target branch onto a new branch, and copied its chat client into the chat
folder. You write the panel component(s) and wire them in. You never change
the backend, the kit's chat client, or anything outside the files listed
below; `kit-tools check-chat` fails the pull request if you do.

## Input

Paths starting `redesign/` are in the capabilities repository (where you
run `kit-tools`); `layout` paths are in the clone.

- The clone's path (the caller gives it).
- `redesign/conventions/<repo>.json`: framework and version, packages,
  styling, and `rules` (each `yes`, `no`, `mixed` or `unknown`), plus
  `layout`: `chat_dir`, `mount` (the root component), `config` and
  `environments`.
- `redesign/chat/designs/<screen>/normalized.html` and `screenshot.png`:
  the panel's states, already mapped onto the theme tokens.
- `redesign/theme.css` and `redesign/DESIGN.md`: the token values.
- `<chat_dir>/chat-client.ts` in the clone: request builders
  (`triageRequest`, `screenRequest`), answer readers (`readTriage`,
  `readScreen`), types and `OUTCOME_TEXT`.

## Rules

1. **Files.** New files only under `layout.chat_dir`. You may edit only
   `layout.mount` and the template it names in `templateUrl` (to place the
   panel), `layout.config` (the app config or root NgModule, to provide
   what the panel needs, such as the HTTP client) and the files in
   `layout.environments` (to add the triage service's address). Never edit
   `chat-client.ts`, `package.json` or a lock file: the panel adds no
   dependency. Import only packages already in `dependencies`.
2. **Requests through the app's own HTTP stack.** Build each request with
   `triageRequest` or `screenRequest` and send it with the app's HTTP client
   (Angular `HttpClient`, the app's `fetch` wrapper, axios if the app uses
   it), so the app's sign-in and bearer token apply. Read every answer with
   `readTriage` or `readScreen` before showing it.
3. **The service's address** comes from the app's environment file, never
   a literal in the panel. Name it `chatServiceUrl` (or the app's own naming
   style).
4. **Follow every rule whose value is `yes` or `no`.** For Angular:
   `standalone-components`, `signal-inputs` (`input()`/`output()` against
   `@Input`/`@Output`), `control-flow-blocks` (`@if`/`@for` against
   `*ngIf`/`*ngFor`), `inject-function` (`inject()` against constructor
   injection), `on-push` (OnPush when `yes`), `component-file-suffix`. For
   `mixed` or `unknown`, follow the newest files of the app.
5. **State** with what the app already uses (`packages.state`); with none,
   the framework's built-ins (Angular signals, React state, Vue refs).
6. **Styling** in the app's own way: `styling.language`. With Tailwind
   (`styling.tailwind`), use the token classes from the normalized designs
   and no arbitrary `[...]` values. Without it, copy the token values you
   need from `redesign/theme.css` into custom properties scoped to the
   panel.
7. **Show answers as text.** Never `innerHTML`, `dangerouslySetInnerHTML`,
   `v-html` or `{@html}`: answers carry reporters' own words.
8. **No `any`** (including Angular's `$any()`).
9. **No git in the clone.** Never commit, push, create or switch branches
   in the clone: its `origin` is the real frontend repository. Leave your
   changes uncommitted; `chat-pr` commits and pushes them on the branch
   `chat-scaffold` made, and `check-chat` fails if anything else happened.
10. **Every state of the design** is reachable: closed, open, loading,
    what-this-screen-does, error, each outcome (with the question back for
    unclear). Show what the answer holds; the service already left out what
    a client may not see.

## Steps

1. Read the conventions, then two or three of the app's newest components
   to see its naming, folder and style habits.
2. Read every normalized design and its screenshot.
3. Write the panel under `chat_dir`, wire it into `mount` (and `config` if
   needed), add the address to the environment files.
4. Run `node tools/kit/kit-tools.mjs check-chat --work <clone>` and fix
   every line it prints.

## Done when

- `check-chat --work <clone>` passes.
- If the clone has its dependencies installed, its own build and lint pass.

Final message: the files you wrote and changed, the conventions you
followed, anything in the designs you could not follow and why, and the
model you ran on.
