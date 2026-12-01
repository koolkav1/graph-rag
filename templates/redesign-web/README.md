# redesign-web templates

The app shell the plugin's `redesign-web` generator writes into
`apps/redesign-web` after the framework's own Nx generator has run: a layout
with the navigation, the light/dark toggle (D36) and the disclaimer banner
(D37), a start page, unit tests, and the Playwright smoke test in both
themes. `common/` is the same for every framework; each framework folder adds
its own. Files end in `__tmpl__` so nothing in the kit repository builds,
lints or formats them; the generator drops the suffix and fills in
`<%- titleLiteral %>` (the title as a string literal) and choose code by
`state`.

The wiring (Tailwind v4, the theme import, the lint block with token-only
Tailwind and, for Angular, D31's rules and the API client seam, the pinned
versions and the `redesign-env` target) is not here: it is in
`scripts/lib/redesign-web.mjs`, which `kit-tools ci` also reads.
