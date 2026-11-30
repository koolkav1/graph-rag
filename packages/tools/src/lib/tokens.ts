// Theme tokens (D33): W3C Design Tokens (DTCG) JSON in, a Tailwind v4 @theme
// with light and dark CSS variables and the DESIGN.md that Stitch and Claude
// Design read out. Deterministic: the same tokens always give the same files.
//
// Dark values: a token may carry `$extensions.mode.dark` (a value or an
// {alias}); the kit emits them under [data-theme="dark"] and for the system
// setting when no theme is chosen.

import { createHash } from 'node:crypto';
import { UserError } from './io.js';

export type TokenCategory =
  | 'color'
  | 'font'
  | 'font-weight'
  | 'text'
  | 'radius'
  | 'spacing'
  | 'shadow'
  | 'breakpoint'
  | 'other';

export interface Token {
  /** Dotted DTCG path, e.g. color.brand.primary. */
  path: string;
  type: string;
  category: TokenCategory;
  /** The utility name: brand-primary in bg-brand-primary, --color-brand-primary. */
  name: string;
  cssVar: string;
  value: string;
  dark: string | null;
  description: string | null;
}

export interface TokenSet {
  tokens: Token[];
  description: string | null;
  /** Tokens of a composite type the kit does not turn into CSS yet. */
  skipped: string[];
  /** sha256 of the source JSON text. */
  hash: string;
}

const SUPPORTED = new Set([
  'color',
  'dimension',
  'fontFamily',
  'fontWeight',
  'shadow',
  'number',
  'duration',
]);
/** DTCG composite types the kit reads past, listing them. */
const COMPOSITE = new Set([
  'typography',
  'border',
  'transition',
  'gradient',
  'strokeStyle',
  'cubicBezier',
]);

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

export const sha256 = (text: string | Buffer) =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`;

interface Raw {
  path: string[];
  type: string | null;
  value: unknown;
  dark: unknown;
  description: string | null;
}

function collect(
  node: Record<string, unknown>,
  path: string[],
  inherited: string | null,
  out: Raw[],
) {
  const type = typeof node.$type === 'string' ? node.$type : inherited;
  if ('$value' in node) {
    const ext = node.$extensions as
      { mode?: Record<string, unknown> } | undefined;
    out.push({
      path,
      type,
      value: node.$value,
      dark: ext?.mode?.dark ?? null,
      description:
        typeof node.$description === 'string' ? node.$description : null,
    });
    return;
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue;
    if (v && typeof v === 'object' && !Array.isArray(v))
      collect(v as Record<string, unknown>, [...path, k], type, out);
  }
}

const ALIAS = /^\{([^{}]+)\}$/;

/** A colour as lowercase #rrggbb (or #rrggbbaa), when it is one the kit can compare. */
export function hexColor(value: string): string | null {
  const v = value.trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    if (h.length === 8 && h.endsWith('ff')) h = h.slice(0, 6);
    return `#${h}`;
  }
  m = v.match(
    /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
  );
  if (m) {
    const hex = (n: number) => n.toString(16).padStart(2, '0');
    const rgb = [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)));
    let alpha = '';
    if (m[4] !== undefined) {
      const a = m[4].endsWith('%')
        ? Number(m[4].slice(0, -1)) / 100
        : Number(m[4]);
      if (a < 1) alpha = hex(Math.round(a * 255));
    }
    return `#${rgb.map(hex).join('')}${alpha}`;
  }
  return null;
}

function cssValue(type: string, value: unknown, where: string): string {
  if (type === 'color') {
    if (typeof value === 'string') return value.trim();
    const v = value as { hex?: string };
    if (v && typeof v.hex === 'string') return v.hex;
    throw new UserError(`${where}: a colour needs a string or a "hex" value`);
  }
  if (type === 'dimension' || type === 'duration') {
    if (typeof value === 'string') return value.trim();
    // A bare number is a length in px (or ms), never a unitless CSS value.
    if (typeof value === 'number')
      return value === 0 ? '0' : `${value}${type === 'duration' ? 'ms' : 'px'}`;
    const v = value as { value?: number; unit?: string };
    if (v && typeof v.value === 'number' && typeof v.unit === 'string')
      return `${v.value}${v.unit}`;
    throw new UserError(`${where}: a ${type} needs a value and a unit`);
  }
  if (type === 'fontFamily') {
    const list = Array.isArray(value) ? value : [value];
    return list
      .map((f) => {
        const s = String(f).trim();
        return /\s/.test(s) && !/^["']/.test(s) ? `"${s}"` : s;
      })
      .join(', ');
  }
  if (type === 'fontWeight' || type === 'number') return String(value);
  if (type === 'shadow') {
    const list = Array.isArray(value) ? value : [value];
    return list
      .map((s) => {
        const x = s as Record<string, unknown>;
        const part = (k: string) => cssValue('dimension', x[k] ?? '0', where);
        return [
          x.inset ? 'inset' : '',
          part('offsetX'),
          part('offsetY'),
          part('blur'),
          part('spread'),
          cssValue('color', x.color, where),
        ]
          .filter(Boolean)
          .join(' ');
      })
      .join(', ');
  }
  throw new UserError(`${where}: $type "${type}" is not supported`);
}

const STRIP: Record<TokenCategory, string[]> = {
  color: ['color', 'colors', 'colour', 'colours'],
  font: ['font', 'fonts', 'font-family', 'family', 'families'],
  'font-weight': ['font', 'font-weight', 'weight', 'weights'],
  text: ['font', 'font-size', 'size', 'sizes', 'text'],
  radius: ['radius', 'radii', 'border-radius', 'rounded', 'corner', 'corners'],
  spacing: ['spacing', 'space', 'spacings'],
  shadow: ['shadow', 'shadows', 'elevation', 'box-shadow'],
  breakpoint: ['breakpoint', 'breakpoints', 'screen', 'screens'],
  other: [],
};
const PREFIX: Record<TokenCategory, string> = {
  color: '--color-',
  font: '--font-',
  'font-weight': '--font-weight-',
  text: '--text-',
  radius: '--radius-',
  spacing: '--spacing-',
  shadow: '--shadow-',
  breakpoint: '--breakpoint-',
  other: '--',
};

function categoryOf(type: string, path: string[]): TokenCategory {
  const p = path.map(kebab);
  if (type === 'color') return 'color';
  if (type === 'fontFamily') return 'font';
  if (type === 'fontWeight') return 'font-weight';
  if (type === 'shadow') return 'shadow';
  if (type === 'dimension') {
    if (STRIP.radius.includes(p[0])) return 'radius';
    if (STRIP.spacing.includes(p[0])) return 'spacing';
    if (STRIP.breakpoint.includes(p[0])) return 'breakpoint';
    if (
      p[0] === 'font-size' ||
      (p[0] === 'font' && ['size', 'sizes', 'font-size'].includes(p[1])) ||
      p[0] === 'text'
    )
      return 'text';
  }
  return 'other';
}

function nameOf(category: TokenCategory, path: string[]): string {
  const p = path.map(kebab);
  let i = 0;
  while (i < p.length - 1 && STRIP[category].includes(p[i])) i++;
  return p.slice(i).join('-');
}

/** Parse and resolve DTCG tokens. Aliases resolve; unknown types and alias loops fail. */
export function parseTokens(text: string, where = 'tokens.json'): TokenSet {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch (err) {
    throw new UserError(`${where}: ${(err as Error).message}`);
  }
  const raw: Raw[] = [];
  collect(json, [], null, raw);
  const byPath = new Map(raw.map((r) => [r.path.join('.'), r]));
  const resolve = (v: unknown, seen: string[]): unknown => {
    const m = typeof v === 'string' ? v.match(ALIAS) : null;
    if (!m) return v;
    if (seen.includes(m[1]))
      throw new UserError(
        `${where}: alias loop ${[...seen, m[1]].join(' -> ')}`,
      );
    const target = byPath.get(m[1]);
    if (!target)
      throw new UserError(`${where}: ${seen[0]} refers to unknown {${m[1]}}`);
    return resolve(target.value, [...seen, m[1]]);
  };
  /** Aliases resolved anywhere inside a value, such as a shadow's colour. */
  const resolveDeep = (v: unknown, seen: string[]): unknown => {
    const r = resolve(v, seen);
    if (Array.isArray(r)) return r.map((x) => resolveDeep(x, seen));
    if (r && typeof r === 'object')
      return Object.fromEntries(
        Object.entries(r).map(([k, x]) => [k, resolveDeep(x, seen)]),
      );
    return r;
  };
  /** A token's dark value: its own, else the dark value of the token it aliases. */
  const darkOf = (r: Raw, seen: string[] = []): unknown => {
    if (r.dark != null) return r.dark;
    const m = typeof r.value === 'string' ? r.value.match(ALIAS) : null;
    const target = m ? byPath.get(m[1]) : undefined;
    return target && !seen.includes(m![1])
      ? darkOf(target, [...seen, m![1]])
      : null;
  };
  const typeOf = (r: Raw, seen: string[] = []): string | null => {
    if (r.type) return r.type;
    const m = typeof r.value === 'string' ? r.value.match(ALIAS) : null;
    const target = m ? byPath.get(m[1]) : undefined;
    return target && !seen.includes(m![1])
      ? typeOf(target, [...seen, m![1]])
      : null;
  };
  const tokens: Token[] = [];
  const skipped: string[] = [];
  const problems: string[] = [];
  const names = new Map<string, string>();
  for (const r of raw) {
    const path = r.path.join('.');
    const type = typeOf(r);
    if (!type) {
      problems.push(`${path}: no $type (on the token or a parent group)`);
      continue;
    }
    if (COMPOSITE.has(type)) {
      skipped.push(`${path} (${type})`);
      continue;
    }
    if (!SUPPORTED.has(type)) {
      problems.push(`${path}: unknown $type "${type}"`);
      continue;
    }
    try {
      const value = cssValue(type, resolveDeep(r.value, [path]), path);
      const darkRaw = darkOf(r);
      const dark =
        darkRaw == null
          ? null
          : cssValue(type, resolveDeep(darkRaw, [path]), path);
      const category = categoryOf(type, r.path);
      const name = nameOf(category, r.path);
      const cssVar = `${PREFIX[category]}${name}`;
      if (names.has(cssVar))
        problems.push(
          `${path} and ${names.get(cssVar)} both become ${cssVar}; rename one`,
        );
      names.set(cssVar, path);
      tokens.push({
        path,
        type,
        category,
        name,
        cssVar,
        value,
        dark,
        description: r.description,
      });
    } catch (err) {
      problems.push((err as Error).message);
    }
  }
  if (problems.length)
    throw new UserError(`${where}:\n  ${problems.join('\n  ')}`);
  if (!tokens.some((t) => t.category === 'color'))
    throw new UserError(`${where}: no colour tokens`);
  tokens.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    tokens,
    description:
      typeof json.$description === 'string' ? json.$description : null,
    skipped,
    hash: sha256(text),
  };
}

export interface ThemeSource {
  /** Repo-relative path of the tokens file. */
  path: string;
  provisional: boolean;
}

const header = (source: ThemeSource, set: TokenSet, what: string) => [
  `Generated by kit-tools design-theme from ${source.path} (${set.hash}).`,
  `Do not edit ${what}: change the tokens and run kit-tools design-theme again.`,
  ...(source.provisional
    ? [
        'PROVISIONAL: these tokens come from the design tool, not from a company theme.',
        'Add inputs/design/tokens.json to replace them.',
      ]
    : []),
];

/** The Tailwind v4 theme: @theme with light values, dark values under [data-theme="dark"] and the system setting. */
export function themeCss(set: TokenSet, source: ThemeSource): string {
  const lines = [
    '/*',
    ...header(source, set, 'this file').map((l) => ` * ${l}`),
    ' *',
    ' * Import it after tailwindcss. The light/dark toggle sets data-theme on <html>;',
    ' * with none set, the system setting decides.',
    ' */',
    '@custom-variant dark {',
    '  &:where([data-theme="dark"], [data-theme="dark"] *) {',
    '    @slot;',
    '  }',
    '  @media (prefers-color-scheme: dark) {',
    '    &:where(:root:not([data-theme]), :root:not([data-theme]) *) {',
    '      @slot;',
    '    }',
    '  }',
    '}',
    '',
    '@theme {',
    ...set.tokens.map((t) => `  ${t.cssVar}: ${t.value};`),
    '}',
  ];
  const dark = set.tokens.filter((t) => t.dark != null);
  if (dark.length) {
    const block = dark.map((t) => `${t.cssVar}: ${t.dark};`);
    lines.push(
      '',
      '[data-theme="dark"] {',
      ...block.map((l) => `  ${l}`),
      '}',
      '',
      '@media (prefers-color-scheme: dark) {',
      '  :root:not([data-theme]) {',
      ...block.map((l) => `    ${l}`),
      '  }',
      '}',
    );
  }
  return `${lines.join('\n')}\n`;
}

const UTILITY: Partial<Record<TokenCategory, string>> = {
  color: 'bg-, text-, border-',
  font: 'font-',
  'font-weight': 'font-',
  text: 'text-',
  radius: 'rounded-',
  spacing: 'p-, m-, gap-',
  shadow: 'shadow-',
};

function corner(value: string): string {
  const px = value.endsWith('rem')
    ? Number(value.slice(0, -3)) * 16
    : Number.parseFloat(value);
  if (!Number.isFinite(px)) return value;
  if (px === 0) return 'Sharp, squared-off edges';
  if (px >= 999) return 'Pill-shaped';
  if (px <= 4) return 'Subtly rounded corners';
  if (px <= 12) return 'Softly rounded corners';
  return 'Generously rounded corners';
}

/** DESIGN.md in the structure Stitch's design-md skill uses, from the tokens alone. */
export function designMd(set: TokenSet, source: ThemeSource): string {
  const of = (c: TokenCategory) => set.tokens.filter((t) => t.category === c);
  const role = (t: Token) => (t.description ? `: ${t.description}` : '');
  const cls = (t: Token) => {
    const u = UTILITY[t.category];
    return u
      ? ` Classes: ${u
          .split(', ')
          .map((p) => `\`${p}${t.name}\``)
          .join(', ')}.`
      : '';
  };
  const lines = [
    '# Design System',
    '',
    ...header(source, set, 'this file').map((l) => `> ${l}`),
    '',
    '## 1. Visual Theme & Atmosphere',
    '',
    set.description ??
      'Not described in the tokens; follow the colours, type and shapes below.',
    '',
    of('color').some((t) => t.dark)
      ? 'The product has a light and a dark theme. Every colour below gives both values; designs show the light theme unless asked for dark.'
      : 'The tokens define one (light) theme.',
    '',
    '## 2. Color Palette & Roles',
    '',
    ...of('color').map(
      (t) =>
        `- **${t.name}** (${t.value}${t.dark ? `; dark ${t.dark}` : ''})${role(t)}.${cls(t)}`,
    ),
    '',
    '## 3. Typography Rules',
    '',
  ];
  const type = [...of('font'), ...of('font-weight'), ...of('text')];
  lines.push(
    ...(type.length
      ? type.map((t) => `- **${t.name}** (${t.value})${role(t)}.${cls(t)}`)
      : ['- No type tokens: use the design tool default sans-serif.']),
    '',
    '## 4. Component Stylings',
    '',
  );
  const radius = of('radius');
  lines.push(
    ...(radius.length
      ? radius.map(
          (t) =>
            `- **Corners ${t.name}**: ${corner(t.value)} (${t.value})${role(t)}.${cls(t)}`,
        )
      : ['- Corners: no radius tokens.']),
    ...of('shadow').map(
      (t) => `- **Shadow ${t.name}** (${t.value})${role(t)}.${cls(t)}`,
    ),
    '',
    '## 5. Layout Principles',
    '',
    ...(of('spacing').length
      ? of('spacing').map((t) => `- **${t.name}** (${t.value})${role(t)}.`)
      : ["- Spacing follows Tailwind's default 4px scale."]),
    ...of('breakpoint').map((t) => `- Breakpoint **${t.name}** at ${t.value}.`),
    '',
    '## Rules for generated designs',
    '',
    '- Use only the colours, fonts, corner radii and shadows listed here. Any other value fails normalize-design.',
    '- Name colours by the token names above (for example `bg-' +
      (of('color')[0]?.name ?? 'primary') +
      '`), not by hex values.',
    ...(set.skipped.length
      ? [
          `- Not converted to CSS yet: ${set.skipped.join(', ')}. Treat them as guidance.`,
        ]
      : []),
    '',
  );
  return lines.join('\n');
}
