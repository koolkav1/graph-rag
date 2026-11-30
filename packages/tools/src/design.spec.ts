// Phase 5.5's deterministic tools: tokens to theme and DESIGN.md, the
// object-literal reader and normalize-design, over the invented example's
// tokens and recorded Stitch output.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeHtml, provisionalTokens } from './lib/normalize.js';
import {
  LiteralError,
  parseObjectLiteral,
  tailwindConfigIn,
} from './lib/object-literal.js';
import { designMd, hexColor, parseTokens, themeCss } from './lib/tokens.js';
import { EXAMPLE } from './testing.js';

const tokensText = readFileSync(join(EXAMPLE, 'design', 'tokens.json'), 'utf8');
const STITCH = join(EXAMPLE, 'recorded', 'redesign', 'chat', 'stitch');
const stitch = (screen: string) =>
  readFileSync(join(STITCH, screen, 'source.html'), 'utf8');
const source = { path: 'inputs/design/tokens.json', provisional: false };

describe('tokens (D33)', () => {
  const set = parseTokens(tokensText);

  it('reads DTCG groups, inherited types, descriptions and dark values', () => {
    const primary = set.tokens.find((t) => t.path === 'color.brand.primary')!;
    expect(primary).toMatchObject({
      category: 'color',
      name: 'brand-primary',
      cssVar: '--color-brand-primary',
      value: '#1d4ed8',
      dark: '#60a5fa',
      description: 'Primary actions and links',
    });
    expect(set.tokens.find((t) => t.path === 'font.family.body')).toMatchObject(
      { cssVar: '--font-body', value: 'Inter, system-ui, sans-serif' },
    );
    expect(set.tokens.find((t) => t.path === 'radius.pill')).toMatchObject({
      cssVar: '--radius-pill',
      value: '9999px',
    });
  });

  it('writes a Tailwind v4 @theme with dark values for the toggle and the system setting', () => {
    const css = themeCss(set, source);
    expect(css).toContain('@theme {\n  --color-border-subtle: #e2e8f0;');
    expect(css).toContain('@custom-variant dark');
    expect(css).toContain(
      '[data-theme="dark"] {\n  --color-border-subtle: #334155;\n  --color-brand-primary: #60a5fa;',
    );
    expect(css).toContain(
      '@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {',
    );
    expect(css).not.toContain('PROVISIONAL');
    expect(themeCss(set, { ...source, provisional: true })).toContain(
      'PROVISIONAL',
    );
  });

  it('writes DESIGN.md in the structure Stitch reads, with roles and classes', () => {
    const md = designMd(set, source);
    for (const heading of [
      '## 1. Visual Theme & Atmosphere',
      '## 2. Color Palette & Roles',
      '## 3. Typography Rules',
      '## 4. Component Stylings',
      '## 5. Layout Principles',
    ])
      expect(md).toContain(heading);
    expect(md).toContain(
      '- **brand-primary** (#1d4ed8; dark #60a5fa): Primary actions and links. Classes: `bg-brand-primary`',
    );
    expect(md).toContain('**Corners pill**: Pill-shaped (9999px)');
    expect(md).toContain('calm and dense');
  });

  it('resolves aliases and fails on loops, unknown types and clashing names', () => {
    const alias = parseTokens(
      JSON.stringify({
        color: {
          $type: 'color',
          base: { blue: { $value: '#00f' } },
          action: {
            $value: '{color.base.blue}',
            $extensions: { mode: { dark: '{color.base.blue}' } },
          },
        },
        typography: { $type: 'typography', body: { $value: {} } },
      }),
    );
    expect(alias.tokens.find((t) => t.name === 'action')).toMatchObject({
      value: '#00f',
      dark: '#00f',
    });
    expect(alias.skipped).toEqual(['typography.body (typography)']);
    expect(() =>
      parseTokens(
        JSON.stringify({
          color: {
            $type: 'color',
            a: { $value: '{color.b}' },
            b: { $value: '{color.a}' },
          },
        }),
      ),
    ).toThrow(/alias loop/);
    expect(() =>
      parseTokens(
        JSON.stringify({ color: { a: { $type: 'colour', $value: '#fff' } } }),
      ),
    ).toThrow(/unknown \$type "colour"/);
    expect(() =>
      parseTokens(
        JSON.stringify({
          color: {
            $type: 'color',
            'brand-primary': { $value: '#fff' },
            brand: { primary: { $value: '#000' } },
          },
        }),
      ),
    ).toThrow(/both become --color-brand-primary/);
  });

  it('compares colours in every common notation', () => {
    expect(hexColor('#FFF')).toBe('#ffffff');
    expect(hexColor('#ffffffff')).toBe('#ffffff');
    expect(hexColor('rgb(29, 78, 216)')).toBe('#1d4ed8');
    expect(hexColor('rgba(0 0 0 / 50%)')).toBe('#00000080');
    expect(hexColor('oklch(0.5 0.2 240)')).toBeNull();
  });
});

describe('the object-literal reader', () => {
  it('reads Stitch configs: unquoted keys, single quotes, comments, trailing commas', () => {
    expect(
      parseObjectLiteral(`{
        // a comment
        darkMode: "class", theme: { extend: { colors: { 'a-b': '#fff', }, }, },
        n: -1.5, ok: true, none: null, list: [1, "x",], /* done */
      }`),
    ).toEqual({
      darkMode: 'class',
      theme: { extend: { colors: { 'a-b': '#fff' } } },
      n: -1.5,
      ok: true,
      none: null,
      list: [1, 'x'],
    });
    expect(
      tailwindConfigIn('tailwind.config = { a: 1 }; console.log(1)'),
    ).toEqual({ a: 1 });
    expect(tailwindConfigIn('window.x = 1')).toBeNull();
  });

  it('never runs code: calls, variables and template substitutions fail', () => {
    for (const bad of [
      '{ plugins: [require("x")] }',
      '{ a: window.location }',
      '{ a: `${x}` }',
    ])
      expect(() => parseObjectLiteral(bad)).toThrow(LiteralError);
  });
});

describe('normalize-design (D34)', () => {
  const { tokens } = parseTokens(tokensText);
  const run = (html: string) =>
    normalizeHtml({ html, tokens, themeHref: '../../../theme.css' });

  it('maps every value of a Stitch screen onto the tokens and removes the CDN and config', () => {
    const { html, report } = run(stitch('chat-result-bug'));
    expect(report.unmapped).toEqual([]);
    expect(report.removed).toEqual([
      'the Tailwind CDN script',
      'the inline Tailwind config',
    ]);
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('tailwind.config');
    expect(html).toContain(
      '<link rel="stylesheet" href="../../../theme.css" />\n</head>',
    );
    const renamed = Object.fromEntries(
      report.classes.map((c) => [c.from, c.to]),
    );
    expect(renamed).toMatchObject({
      'bg-background-light': 'bg-surface-page',
      'text-slate-900': 'text-text-body',
      'bg-white': 'bg-surface-panel',
      'bg-primary': 'bg-brand-primary',
      'hover:bg-primary/10': 'hover:bg-brand-primary/10',
      'text-red-700': 'text-status-bug',
      'font-display': 'font-body',
      rounded: 'rounded-control',
      'rounded-lg': 'rounded-panel',
      shadow: 'shadow-sm',
      'outline-none': 'outline-hidden',
    });
    // The tokens switch in dark mode by themselves.
    expect(report.dropped).toContain('dark:bg-background-dark');
    expect(report.dropped).toContain('dark:text-red-400');
    expect(html).not.toContain('dark:');
    expect(report.arbitrary).toEqual(['max-w-[420px]']);
  });

  it('normalizes all twelve recorded chat states without a value left over', () => {
    const screens = [
      'chat-closed',
      'chat-open',
      'chat-loading',
      'chat-screen-answer',
      'chat-error',
      'chat-result-bug',
      'chat-result-regression',
      'chat-result-feature-request',
      'chat-result-works-as-designed',
      'chat-result-unclear',
      'chat-result-staff-detail',
      'chat-report-sent',
    ];
    for (const s of screens) expect(run(stitch(s)).report.unmapped).toEqual([]);
  });

  it('fails on any value no token holds, in classes, configs and styles', () => {
    const html = stitch('chat-open')
      .replace('"primary": "#1d4ed8"', '"primary": "#ff00ff"')
      .replace('text-sm font-semibold', 'text-sm font-semibold text-pink-500')
      .replace('</style>', 'h2 { color: #123456; }</style>')
      .replace('theme: {', 'theme: { boxShadow: { x: "0 0 1px red" },');
    const { report } = run(html);
    expect(report.unmapped).toEqual([
      { what: 'colour bg-primary', value: '#ff00ff' },
      { what: 'colour hover:bg-primary', value: '#ff00ff' },
      { what: 'colour in a <style> block', value: '#123456' },
      { what: 'colour text-pink-500', value: '#ec4899' },
      {
        what: 'config theme.boxShadow',
        value: 'not a theme value the kit maps',
      },
    ]);
    expect(
      run('<div class="bg-opacity-50 bg-[#123456] font-[Comic_Sans]"></div>')
        .report.unmapped,
    ).toEqual([
      {
        what: 'class bg-opacity-50',
        value: 'removed in Tailwind v4; use a /opacity modifier',
      },
      { what: 'colour bg-[#123456]', value: '#123456' },
      { what: 'font [Comic_Sans]', value: 'Comic Sans' },
    ]);
  });

  it('reports a config that is code, not values', () => {
    const { report } = run(
      '<script>tailwind.config = { plugins: [require("forms")] }</script>',
    );
    expect(report.unmapped[0].what).toBe('the inline Tailwind config');
  });

  it('takes provisional tokens from the designs when there is no company theme', () => {
    const json = provisionalTokens([
      stitch('chat-open'),
      stitch('chat-result-bug'),
    ]);
    expect(json.$description).toMatch(/^PROVISIONAL/);
    const set = parseTokens(JSON.stringify(json));
    const names = set.tokens.map((t) => `${t.cssVar}: ${t.value}`);
    expect(names).toContain('--color-primary: #1d4ed8');
    expect(names).toContain('--color-slate-500: #64748b');
    expect(names).toContain('--color-red-700: #b91c1c');
    expect(names).toContain('--font-display: Inter, sans-serif');
    expect(names).toContain('--radius-lg: 0.75rem');
    // With them, the same screens normalize with nothing unmapped.
    expect(
      normalizeHtml({
        html: stitch('chat-result-bug'),
        tokens: set.tokens,
        themeHref: 'theme.css',
      }).report.unmapped,
    ).toEqual([]);
  });
});

describe('normalize-design edge cases (review of build step 5b)', () => {
  const tokens = parseTokens(
    JSON.stringify({
      color: {
        $type: 'color',
        surface: {
          $value: '#ffffff',
          $extensions: { mode: { dark: '#0f172a' } },
        },
        text: {
          $value: '#0f172a',
          $extensions: { mode: { dark: '#f8fafc' } },
        },
        brand: { primary: { $value: '#1d4ed8' } },
        card: { $value: '{color.surface}' },
        ink: { $value: '#111111' },
      },
      radius: {
        $type: 'dimension',
        sm: { $value: '4px' },
        md: { $value: 8 },
        lg: { $value: '12px' },
      },
      shadow: {
        $type: 'shadow',
        card: {
          $value: {
            offsetX: '0px',
            offsetY: '1px',
            blur: '2px',
            spread: '0px',
            color: '{color.ink}',
          },
        },
      },
    }),
  ).tokens;
  const run = (body: string, config = '{}') =>
    normalizeHtml({
      html: `<html><head><script src="https://cdn.tailwindcss.com"></script><script>tailwind.config = ${config}</script></head><body>${body}</body></html>`,
      tokens,
      themeHref: 'theme.css',
    });

  it('maps a class by the value the design gave it, not by a matching token name', () => {
    const r = run(
      '<div class="bg-brand-primary"></div>',
      '{ theme: { extend: { colors: { "brand-primary": "#ff00aa" } } } }',
    );
    expect(r.report.unmapped).toContainEqual({
      what: 'colour bg-brand-primary',
      value: '#ff00aa',
    });
  });

  it('maps a v3 radius by its v3 size, and fails a v3 name the theme gives another size', () => {
    expect(run('<div class="rounded-lg"></div>').html).toContain(
      'class="rounded-md"',
    );
    const r = run('<div class="rounded-md"></div>');
    expect(r.report.unmapped).toContainEqual({
      what: 'corner radius md',
      value: '0.375rem',
    });
  });

  it('never maps a dark: class onto a token that switches to another value in dark mode', () => {
    const r = run('<p class="text-slate-900 dark:text-white"></p>');
    expect(r.report.unmapped).toContainEqual({
      what: 'colour dark:text-white',
      value: '#ffffff',
    });
    expect(run('<p class="bg-white dark:bg-slate-900"></p>').html).toContain(
      'class="bg-card"',
    );
  });

  it('keeps a dark: sibling whose opacity differs from its light one', () => {
    expect(
      run('<p class="bg-white/50 dark:bg-slate-900/80"></p>').html,
    ).toContain('class="bg-card/50 dark:bg-card/80"');
  });

  it('treats class names such as "constructor" as plain names', () => {
    const r = run('<p class="constructor rounded-constructor"></p>');
    expect(r.html).toContain('class="constructor rounded-constructor"');
  });

  it('reads colours in CSS values only, in every colour form, and in SVG attributes and @apply', () => {
    const r = run(
      '<style>#fade { color: hsl(0 100% 50%); background: url(#add); } .x { @apply bg-red-500; } a { color: red; }</style><svg fill="#ff00ff"></svg><p style="content: \'&#160;\'"></p>',
    );
    const values = r.report.unmapped.map((u) => u.value);
    expect(values).toEqual(
      expect.arrayContaining(['hsl(0 100% 50%)', '#ff00ff', 'red', '#ef4444']),
    );
    expect(values).not.toContain('#fade');
    expect(values).not.toContain('#add');
    expect(values).not.toContain('#160');
  });

  it('takes provisional tokens from arbitrary values written with underscores', () => {
    const json = provisionalTokens(['<div class="bg-[rgb(1_2_3)]"></div>']) as {
      color: Record<string, unknown>;
    };
    expect(json.color).toHaveProperty('custom-010203');
  });

  it('carries an alias its dark value, resolves aliases inside shadows, and gives numbers a unit', () => {
    expect(tokens.find((t) => t.path === 'color.card')).toMatchObject({
      value: '#ffffff',
      dark: '#0f172a',
    });
    expect(tokens.find((t) => t.path === 'shadow.card')?.value).toBe(
      '0px 1px 2px 0px #111111',
    );
    expect(tokens.find((t) => t.path === 'radius.md')?.value).toBe('8px');
  });

  it('makes dark: follow the system setting when no theme is chosen', () => {
    const css = themeCss(
      parseTokens(
        JSON.stringify({ color: { $type: 'color', a: { $value: '#000000' } } }),
      ),
      { path: 't.json', provisional: false },
    );
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain(':root:not([data-theme])');
  });
});
