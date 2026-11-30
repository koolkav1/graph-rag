---
name: tailwind-v4-tokens
description: How the kit's design tokens become Tailwind CSS v4 - the @theme in redesign/theme.css, token-only utility classes, light and dark themes through data-theme, and what normalize-design changes in a design tool's Tailwind v3 output. Use when writing or reviewing markup that must use only the theme tokens.
---

# Tailwind v4 and the theme tokens

The kit turns the company's design tokens (W3C DTCG JSON in
`inputs/design/tokens.json`) into `redesign/theme.css` and
`redesign/DESIGN.md` with `kit-tools design-theme`. Without company tokens,
`normalize-design` takes provisional ones from the first designs; every file
built from them says PROVISIONAL.

## What theme.css holds

- `@theme { ... }`: one CSS variable per token, in Tailwind v4's namespaces:
  `--color-*`, `--font-*`, `--font-weight-*`, `--text-*`, `--radius-*`,
  `--spacing-*`, `--shadow-*`, `--breakpoint-*`. A token
  `color.brand.primary` is `--color-brand-primary`, so the class is
  `bg-brand-primary`, `text-brand-primary`, `border-brand-primary`.
- `[data-theme="dark"] { ... }` and a `prefers-color-scheme: dark` block:
  the dark values. The same class switches colour by itself, so markup never
  needs a `dark:` class for a token colour.
- `@custom-variant dark`: `dark:` applies when `data-theme="dark"` is on an
  ancestor, or when no `data-theme` is set and the system is dark, matching
  the tokens. It is for the rare case that needs it.

Import it after Tailwind:

```css
@import 'tailwindcss';
@import '../redesign/theme.css';
```

## Rules for markup

1. Only token classes for colours, fonts, corner radii and shadows. Never a
   default palette colour (`text-gray-500`) or an arbitrary value
   (`bg-[#1d4ed8]`, `rounded-[10px]`); lint bans arbitrary values
   (`eslint-plugin-better-tailwindcss`).
2. Opacity modifiers are fine: `bg-brand-primary/10`.
3. Layout utilities (`flex`, `gap-2`, `p-4`, `max-w-md`) use Tailwind's
   scale. A design's arbitrary layout value (`max-w-[420px]`, listed under
   `arbitrary` in `normalize.json`) becomes the nearest scale value.
4. The light/dark toggle sets `data-theme` on `<html>` to `light` or `dark`
   and stores the choice; with no choice stored it removes the attribute, so
   the system setting decides.

## What normalize-design did to a design

Read `redesign/<subject>/designs/<screen>/normalize.json`:

- `classes`: every class it renamed, such as `bg-primary` to
  `bg-brand-primary` (by value), `shadow` to `shadow-sm` and `outline-none`
  to `outline-hidden` (Tailwind v4 renames).
- `dropped`: `dark:` classes the tokens make redundant.
- `removed`: the Tailwind CDN script and the inline config.
- `arbitrary`: values left for you to replace with the scale.
- `unmapped`: values no token holds. The design is not normalized until this
  is empty; a person adds a token or the design is regenerated. Never map
  such a value by eye.
