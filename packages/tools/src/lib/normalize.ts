// normalize-design (D34): every design starts as HTML (Stitch's export or
// Claude Design's). This turns Stitch's inline Tailwind v3 config into the v4
// theme: each colour, font, corner radius and spacing value is mapped onto a
// theme token by value, classes are renamed to the tokens, Tailwind v3 names
// that v4 renamed are renamed, and the CDN and config scripts are removed. A
// value no token holds fails the design; nothing is guessed. Arbitrary values
// that are not theme values (a max width, say) are listed for the conversion
// step, where lint bans them (D31).

import {
  type Literal,
  LiteralError,
  tailwindConfigIn,
} from './object-literal.js';
import { v3Palette } from './tailwind-v3-palette.js';
import { hexColor, type Token } from './tokens.js';

export interface NormalizeReport {
  /** Every class renamed, with how often. */
  classes: { from: string; to: string; count: number }[];
  /** Classes dropped because the theme switches the token in dark mode by itself. */
  dropped: string[];
  removed: string[];
  /** Values no token holds. Any entry fails the design. */
  unmapped: { what: string; value: string }[];
  /** Arbitrary values that are not theme values, left for the conversion step. */
  arbitrary: string[];
  scripts_kept: number;
}

interface SourceTheme {
  colors: Map<string, string>;
  fonts: Map<string, string[]>;
  radius: Map<string, string>;
  spacing: Map<string, string>;
  fontSize: Map<string, string>;
  unsupported: string[];
}

const SUPPORTED_KEYS = [
  'colors',
  'fontFamily',
  'borderRadius',
  'spacing',
  'fontSize',
];

/** Tailwind v3's default corner radii, by class suffix. */
const V3_RADIUS: Record<string, string> = {
  none: '0px',
  sm: '0.125rem',
  DEFAULT: '0.25rem',
  md: '0.375rem',
  lg: '0.5rem',
  xl: '0.75rem',
  '2xl': '1rem',
  '3xl': '1.5rem',
  full: '9999px',
};

/** v3 names that v4 renamed (https://tailwindcss.com/docs/upgrade-guide). */
const V4_RENAMES: Record<string, string> = {
  'shadow-sm': 'shadow-xs',
  shadow: 'shadow-sm',
  'drop-shadow-sm': 'drop-shadow-xs',
  'drop-shadow': 'drop-shadow-sm',
  'blur-sm': 'blur-xs',
  blur: 'blur-sm',
  'backdrop-blur-sm': 'backdrop-blur-xs',
  'backdrop-blur': 'backdrop-blur-sm',
  'rounded-sm': 'rounded-xs',
  rounded: 'rounded-sm',
  'outline-none': 'outline-hidden',
  ring: 'ring-3',
  'overflow-ellipsis': 'text-ellipsis',
  'decoration-slice': 'box-decoration-slice',
  'decoration-clone': 'box-decoration-clone',
};
const V4_PREFIX_RENAMES: [string, string][] = [
  ['flex-shrink', 'shrink'],
  ['flex-grow', 'grow'],
];
const V4_REMOVED = /^(bg|text|border|divide|ring|placeholder)-opacity-/;

/** An own property only: class names such as "constructor" are not keys. */
const own = <T>(o: Record<string, T>, k: string): T | undefined =>
  Object.hasOwn(o, k) ? o[k] : undefined;

/** A CSS colour function or hex literal (hexColor reads only hex and rgb). */
const COLOR_LITERAL =
  /^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(.*\))$/i;

const COLOR_PREFIXES = [
  'ring-offset',
  'border-x',
  'border-y',
  'border-t',
  'border-r',
  'border-b',
  'border-l',
  'border-s',
  'border-e',
  'decoration',
  'placeholder',
  'outline',
  'divide',
  'accent',
  'caret',
  'shadow',
  'stroke',
  'border',
  'from',
  'fill',
  'ring',
  'text',
  'via',
  'bg',
  'to',
];
const SPACING_PREFIXES = [
  'p',
  'px',
  'py',
  'pt',
  'pr',
  'pb',
  'pl',
  'ps',
  'pe',
  'm',
  'mx',
  'my',
  'mt',
  'mr',
  'mb',
  'ml',
  'ms',
  'me',
  'gap',
  'gap-x',
  'gap-y',
  'space-x',
  'space-y',
  'w',
  'h',
  'size',
  'min-w',
  'min-h',
  'max-w',
  'max-h',
  'inset',
  'top',
  'right',
  'bottom',
  'left',
];

/** A length in px, for comparing values; null when it is not a plain length. */
export function lengthPx(value: string): string | null {
  const v = value.trim();
  const m = v.match(/^(-?\d*\.?\d+)(px|rem)?$/);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === 'rem' ? 16 : 1);
  return `${Math.round(n * 1000) / 1000}px`;
}

function flattenColors(
  value: Literal,
  prefix: string,
  out: Map<string, string>,
) {
  if (typeof value === 'string') {
    out.set(prefix, value);
    return;
  }
  if (value && typeof value === 'object' && !Array.isArray(value))
    for (const [k, v] of Object.entries(value))
      flattenColors(
        v,
        k === 'DEFAULT' ? prefix : prefix ? `${prefix}-${k}` : k,
        out,
      );
}

export function sourceTheme(config: Literal | null): SourceTheme {
  const t: SourceTheme = {
    colors: new Map(),
    fonts: new Map(),
    radius: new Map(),
    spacing: new Map(),
    fontSize: new Map(),
    unsupported: [],
  };
  const cfg = (config ?? {}) as Record<string, Literal>;
  const theme = (cfg.theme ?? {}) as Record<string, Literal>;
  const extend = (theme.extend ?? {}) as Record<string, Literal>;
  for (const [where, block] of [
    ['theme', theme],
    ['theme.extend', extend],
  ] as const) {
    for (const [key, value] of Object.entries(block)) {
      if (where === 'theme' && key === 'extend') continue;
      if (!SUPPORTED_KEYS.includes(key)) {
        t.unsupported.push(`${where}.${key}`);
        continue;
      }
      const obj = (value ?? {}) as Record<string, Literal>;
      if (key === 'colors') flattenColors(obj, '', t.colors);
      for (const [name, v] of Object.entries(obj)) {
        if (key === 'fontFamily')
          t.fonts.set(name, (Array.isArray(v) ? v : [v]).map(String));
        if (key === 'borderRadius') t.radius.set(name, String(v));
        if (key === 'spacing') t.spacing.set(name, String(v));
        if (key === 'fontSize')
          t.fontSize.set(name, String(Array.isArray(v) ? v[0] : v));
      }
    }
  }
  return t;
}

const firstFamily = (f: string) =>
  f
    .split(',')[0]
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();

/** Split a class on ':' outside brackets: variants, then the utility. */
function splitVariants(cls: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of cls) {
    if (c === '[') depth++;
    if (c === ']') depth--;
    if (c === ':' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** The last '/' outside brackets splits off an opacity modifier. */
function splitAlpha(rest: string): [string, string] {
  let depth = 0;
  for (let i = rest.length - 1; i >= 0; i--) {
    if (rest[i] === ']') depth++;
    if (rest[i] === '[') depth--;
    if (rest[i] === '/' && depth === 0)
      return [rest.slice(0, i), rest.slice(i)];
  }
  return [rest, ''];
}

interface Lookups {
  light: Map<string, Token>;
  dark: Map<string, Token>;
  /** Colours that stay the same in dark mode, for a dark: class. */
  constant: Map<string, Token>;
  font: Map<string, Token>;
  radius: Map<string, Token>;
  spacing: Map<string, Token>;
  text: Map<string, Token>;
  names: Map<string, Set<string>>;
}

function lookups(tokens: Token[]): Lookups {
  const l: Lookups = {
    light: new Map(),
    dark: new Map(),
    constant: new Map(),
    font: new Map(),
    radius: new Map(),
    spacing: new Map(),
    text: new Map(),
    names: new Map(),
  };
  const put = (m: Map<string, Token>, k: string | null, t: Token) => {
    if (k && !m.has(k)) m.set(k, t);
  };
  for (const t of tokens) {
    if (!l.names.has(t.category)) l.names.set(t.category, new Set());
    l.names.get(t.category)!.add(t.name);
    if (t.category === 'color') {
      put(l.light, hexColor(t.value), t);
      put(l.dark, t.dark ? hexColor(t.dark) : null, t);
      if (!t.dark || hexColor(t.dark) === hexColor(t.value))
        put(l.constant, hexColor(t.value), t);
    }
    if (t.category === 'font') put(l.font, firstFamily(t.value), t);
    if (t.category === 'radius') put(l.radius, lengthPx(t.value), t);
    if (t.category === 'spacing') put(l.spacing, lengthPx(t.value), t);
    if (t.category === 'text') put(l.text, lengthPx(t.value), t);
  }
  return l;
}

interface Ctx {
  src: SourceTheme;
  look: Lookups;
  palette: Map<string, string>;
  report: NormalizeReport;
  renamed: Map<string, { to: string; count: number }>;
  arbitrary: Set<string>;
}

const unmapped = (ctx: Ctx, what: string, value: string) => {
  if (!ctx.report.unmapped.some((u) => u.what === what && u.value === value))
    ctx.report.unmapped.push({ what, value });
};

/** A class's colour reference, resolved to a value, or null when it is not a colour. */
function colorValue(ctx: Ctx, rest: string): string | null {
  if (rest.startsWith('[') && rest.endsWith(']')) {
    const inner = rest
      .slice(1, -1)
      .replace(/_/g, ' ')
      .replace(/^color:/, '');
    return COLOR_LITERAL.test(inner.trim()) ? inner : null;
  }
  return ctx.src.colors.get(rest) ?? ctx.palette.get(rest) ?? null;
}

type Mapped =
  | { kind: 'keep' }
  | {
      kind: 'to';
      cls: string;
      token?: Token;
      key?: string;
      dark?: boolean;
      alpha?: string;
    };

function mapUtility(ctx: Ctx, variants: string[], utility: string): Mapped {
  const lead = utility.match(/^(!?)(-?)(.*?)(!?)$/)!;
  const [, bang, neg, body, trail] = lead;
  const wrap = (u: string) =>
    [...variants, `${bang}${neg}${u}${trail}`].join(':');
  const isDark = variants.includes('dark');
  const key = [...variants.filter((v) => v !== 'dark')];

  if (V4_REMOVED.test(body)) {
    unmapped(
      ctx,
      `class ${utility}`,
      'removed in Tailwind v4; use a /opacity modifier',
    );
    return { kind: 'keep' };
  }
  const renamed = own(V4_RENAMES, body);
  if (renamed && !body.startsWith('rounded'))
    return { kind: 'to', cls: wrap(renamed) };
  for (const [from, to] of V4_PREFIX_RENAMES)
    if (body === from || body.startsWith(`${from}-`))
      return { kind: 'to', cls: wrap(to + body.slice(from.length)) };

  // Colours.
  for (const p of COLOR_PREFIXES) {
    if (!body.startsWith(`${p}-`)) continue;
    const [rest, alpha] = splitAlpha(body.slice(p.length + 1));
    // A class is mapped by the value the design gave it; a token's name
    // alone is kept only when the design defines no value of its own.
    const value = colorValue(ctx, rest);
    if (value == null) {
      if (ctx.look.names.get('color')?.has(rest)) return { kind: 'keep' };
      break;
    }
    const hex = hexColor(value);
    // A dark: class needs a token with that dark value, or one that does
    // not change in dark mode; a light-only match would switch with the theme.
    const token = !hex
      ? undefined
      : isDark
        ? (ctx.look.dark.get(hex) ?? ctx.look.constant.get(hex))
        : ctx.look.light.get(hex);
    if (!token) {
      unmapped(
        ctx,
        `colour ${variants.length ? `${variants.join(':')}:` : ''}${p}-${rest}`,
        value,
      );
      return { kind: 'keep' };
    }
    return {
      kind: 'to',
      cls: wrap(`${p}-${token.name}${alpha}`),
      token,
      key: [...key, p].join(':'),
      dark: isDark && hex ? ctx.look.dark.get(hex) === token : false,
      alpha,
    };
  }

  // Fonts.
  const font = body.match(/^font-(.+)$/);
  if (
    font &&
    (ctx.src.fonts.has(font[1]) ||
      (font[1].startsWith('[') && !/^\[\d+\]$/.test(font[1])))
  ) {
    const families = font[1].startsWith('[')
      ? [font[1].slice(1, -1).replace(/_/g, ' ')]
      : ctx.src.fonts.get(font[1])!;
    const token = ctx.look.font.get(firstFamily(families.join(',')));
    if (!token) {
      unmapped(ctx, `font ${font[1]}`, families.join(', '));
      return { kind: 'keep' };
    }
    return { kind: 'to', cls: wrap(`font-${token.name}`) };
  }

  // Corner radii.
  const radius = body.match(
    /^rounded(-(?:tl|tr|br|bl|ss|se|es|ee|t|r|b|l|s|e))?(?:-(.+))?$/,
  );
  if (radius) {
    const side = radius[1] ?? '';
    const name = radius[2] ?? 'DEFAULT';
    const radiusNames = ctx.look.names.get('radius');
    const fromConfig = ctx.src.radius.get(name);
    const arbitrary = name.startsWith('[') ? name.slice(1, -1) : undefined;
    // Stitch writes Tailwind v3, so a bare rounded-lg means v3's 0.5rem.
    const value = fromConfig ?? arbitrary ?? own(V3_RADIUS, name);
    if (value === undefined) return { kind: 'keep' }; // a token's own name, or not a radius
    const token = ctx.look.radius.get(lengthPx(value) ?? value);
    if (token) return { kind: 'to', cls: wrap(`rounded${side}-${token.name}`) };
    const v4 = own(
      V4_RENAMES,
      `rounded${name === 'DEFAULT' ? '' : `-${name}`}`,
    );
    const v4Name = (v4 ?? `rounded-${name}`).replace(/^rounded-?/, '');
    if (
      fromConfig !== undefined ||
      arbitrary !== undefined ||
      radiusNames?.has(v4Name || 'DEFAULT')
    ) {
      // A theme value no token holds, or a v3 name the theme gives another size.
      unmapped(ctx, `corner radius ${name}`, value);
      return { kind: 'keep' };
    }
    if (v4)
      return {
        kind: 'to',
        cls: wrap(side ? v4.replace('rounded', `rounded${side}`) : v4),
      };
    return { kind: 'keep' };
  }

  // Font sizes (text-<name> that is not a colour).
  const size = body.match(/^text-(.+)$/);
  if (size) {
    const [rest] = splitAlpha(size[1]);
    const configured = ctx.src.fontSize.get(rest);
    const arbitrary = rest.startsWith('[') ? rest.slice(1, -1) : undefined;
    const value = configured ?? arbitrary;
    if (value !== undefined && lengthPx(value)) {
      const token = ctx.look.text.get(lengthPx(value)!);
      if (token) return { kind: 'to', cls: wrap(`text-${token.name}`) };
      if (configured !== undefined) {
        unmapped(ctx, `font size ${rest}`, value);
        return { kind: 'keep' };
      }
    }
  }

  // Configured spacing names.
  for (const p of SPACING_PREFIXES) {
    if (!body.startsWith(`${p}-`)) continue;
    const name = body.slice(p.length + 1);
    const value = ctx.src.spacing.get(name);
    if (value === undefined) continue;
    const token = ctx.look.spacing.get(lengthPx(value) ?? value);
    if (!token) {
      unmapped(ctx, `spacing ${name}`, value);
      return { kind: 'keep' };
    }
    return { kind: 'to', cls: wrap(`${p}-${token.name}`) };
  }

  if (body.includes('[')) ctx.arbitrary.add(utility);
  return { kind: 'keep' };
}

function mapClassList(ctx: Ctx, list: string): string {
  const classes = list.split(/\s+/).filter(Boolean);
  const mapped = classes.map((cls) => {
    const parts = splitVariants(cls);
    const utility = parts.pop()!;
    return { cls, m: mapUtility(ctx, parts, utility) };
  });
  // A dark: class that lands on the same token as its light sibling is
  // redundant: the token itself switches in dark mode.
  const base = new Map<string, string>();
  for (const { m } of mapped)
    if (m.kind === 'to' && m.token && m.key && !m.dark)
      base.set(m.key, `${m.token.cssVar}${m.alpha ?? ''}`);
  const out: string[] = [];
  for (const { cls, m } of mapped) {
    if (m.kind === 'keep') {
      out.push(cls);
      continue;
    }
    if (
      m.dark &&
      m.key &&
      base.get(m.key) === `${m.token?.cssVar}${m.alpha ?? ''}`
    ) {
      ctx.report.dropped.push(cls);
      continue;
    }
    out.push(m.cls);
    if (m.cls !== cls) {
      const r = ctx.renamed.get(cls) ?? { to: m.cls, count: 0 };
      r.count++;
      ctx.renamed.set(cls, r);
    }
  }
  return out.join(' ');
}

/** Property values in which a bare word is a named colour. */
const COLOR_PROPERTY =
  /^(color|background(-color)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|fill|stroke|caret-color|accent-color|text-decoration(-color)?|column-rule(-color)?)$/i;
const NOT_A_COLOR = new Set([
  'transparent',
  'currentcolor',
  'inherit',
  'initial',
  'unset',
  'revert',
  'none',
  'auto',
  'solid',
  'dashed',
  'dotted',
  'double',
  'hidden',
  'thin',
  'medium',
  'thick',
  'no-repeat',
  'repeat',
  'center',
  'cover',
  'contain',
]);

/** One CSS value's colours become token variables; anything else is left alone. */
function mapCssValue(
  ctx: Ctx,
  value: string,
  where: string,
  property = '',
): string {
  // A value that is one bare word, in a colour property, is a named colour.
  const word = value.trim().toLowerCase();
  if (
    /^[a-z]+$/.test(word) &&
    COLOR_PROPERTY.test(property) &&
    !NOT_A_COLOR.has(word)
  ) {
    unmapped(ctx, `colour in ${where}`, word);
    return value;
  }
  return value.replace(
    /url\([^)]*\)|var\([^)]*\)|&#x?[0-9a-f]+;?|#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi,
    (literal) => {
      if (/^(url\(|var\(|&)/i.test(literal)) return literal;
      const hex = hexColor(literal);
      const token = hex ? ctx.look.light.get(hex) : undefined;
      if (!token) {
        unmapped(ctx, `colour in ${where}`, literal);
        return literal;
      }
      return `var(${token.cssVar})`;
    },
  );
}

/**
 * Colours in inline styles and <style> blocks become token variables. Only
 * declaration values are read, so selectors such as #fade are not colours;
 * `@apply` lists are mapped like class lists.
 */
function mapCss(ctx: Ctx, css: string, where: string): string {
  return css
    .replace(
      /@apply\s+([^;{}]+)/g,
      (_, list: string) => `@apply ${mapClassList(ctx, list.trim())}`,
    )
    .replace(
      /([\w-]+)(\s*:\s*)([^;{}]+)(?=[;}]|$)/g,
      (_, prop: string, colon: string, value: string) =>
        `${prop}${colon}${mapCssValue(ctx, value, where, prop)}`,
    );
}

export interface NormalizeInput {
  html: string;
  tokens: Token[];
  /** Where the normalized file links the theme from. */
  themeHref: string;
}

export function normalizeHtml(input: NormalizeInput): {
  html: string;
  report: NormalizeReport;
} {
  const report: NormalizeReport = {
    classes: [],
    dropped: [],
    removed: [],
    unmapped: [],
    arbitrary: [],
    scripts_kept: 0,
  };
  let config: Literal | null = null;
  let html = input.html.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script>\s*/gi,
    (whole, attrs: string, body: string) => {
      if (/src\s*=\s*["'][^"']*cdn\.tailwindcss\.com/i.test(attrs)) {
        report.removed.push('the Tailwind CDN script');
        return '';
      }
      try {
        const found = tailwindConfigIn(body);
        if (found !== null) {
          config = found;
          report.removed.push('the inline Tailwind config');
          return '';
        }
      } catch (err) {
        if (err instanceof LiteralError) {
          report.unmapped.push({
            what: 'the inline Tailwind config',
            value: err.message,
          });
          return whole;
        }
        throw err;
      }
      report.scripts_kept++;
      return whole;
    },
  );
  const ctx: Ctx = {
    src: sourceTheme(config),
    look: lookups(input.tokens),
    palette: v3Palette(),
    report,
    renamed: new Map(),
    arbitrary: new Set(),
  };
  for (const key of ctx.src.unsupported)
    unmapped(ctx, `config ${key}`, 'not a theme value the kit maps');

  html = html.replace(
    /(\sclass\s*=\s*)(["'])([\s\S]*?)\2/gi,
    (_, pre: string, q: string, list: string) =>
      `${pre}${q}${mapClassList(ctx, list)}${q}`,
  );
  html = html.replace(
    /(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi,
    (_, pre: string, q: string, css: string) =>
      `${pre}${q}${mapCss(ctx, css, 'a style attribute')}${q}`,
  );
  html = html.replace(
    /(\s(?:fill|stroke|stop-color|bgcolor|color)\s*=\s*)(["'])([^"']*)\2/gi,
    (_, pre: string, q: string, value: string) =>
      `${pre}${q}${mapCssValue(ctx, value, 'an attribute', 'color')}${q}`,
  );
  html = html.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_, open: string, css: string, close: string) =>
      `${open}${mapCss(ctx, css, 'a <style> block')}${close}`,
  );
  const link = `<link rel="stylesheet" href="${input.themeHref}" />`;
  if (!html.includes(link))
    html = /<\/head>/i.test(html)
      ? html.replace(/<\/head>/i, `  ${link}\n</head>`)
      : `${link}\n${html}`;

  report.classes = [...ctx.renamed.entries()]
    .map(([from, r]) => ({ from, to: r.to, count: r.count }))
    .sort((a, b) => (a.from < b.from ? -1 : 1));
  report.dropped = [...new Set(report.dropped)].sort();
  report.arbitrary = [...ctx.arbitrary].sort();
  report.unmapped.sort((a, b) =>
    a.what === b.what ? (a.value < b.value ? -1 : 1) : a.what < b.what ? -1 : 1,
  );
  return { html, report };
}

/**
 * Provisional DTCG tokens from the designs themselves, for a product with no
 * company theme (D33): every colour, font and corner radius the designs'
 * configs name, and every default-palette or arbitrary colour they use.
 */
export function provisionalTokens(htmls: string[]): Record<string, unknown> {
  const colors = new Map<string, string>();
  const fonts = new Map<string, string[]>();
  const radius = new Map<string, string>();
  const byValue = new Set<string>();
  const add = <T>(m: Map<string, T>, name: string, v: T, key: string) => {
    if (byValue.has(key)) return;
    byValue.add(key);
    let n = name;
    for (let i = 2; m.has(n); i++) n = `${name}-${i}`;
    m.set(n, v);
  };
  const palette = v3Palette();
  for (const html of htmls) {
    let config: Literal | null = null;
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        config = tailwindConfigIn(m[1]) ?? config;
      } catch {
        // normalize-design reports an unreadable config
      }
    }
    const src = sourceTheme(config);
    for (const [name, v] of src.colors) {
      const hex = hexColor(v);
      if (hex) add(colors, name, hex, `color:${hex}`);
    }
    for (const [name, v] of src.fonts)
      add(fonts, name, v, `font:${firstFamily(v.join(','))}`);
    for (const [name, v] of src.radius)
      add(
        radius,
        name === 'DEFAULT' ? 'default' : name,
        v,
        `radius:${lengthPx(v) ?? v}`,
      );
    for (const m of html.matchAll(/\sclass\s*=\s*(["'])([\s\S]*?)\1/gi))
      for (const cls of m[2].split(/\s+/).filter(Boolean)) {
        const utility = splitVariants(cls).pop()!.replace(/^!?-?/, '');
        for (const p of COLOR_PREFIXES) {
          if (!utility.startsWith(`${p}-`)) continue;
          const [rest] = splitAlpha(utility.slice(p.length + 1));
          const inner = rest.startsWith('[')
            ? rest.slice(1, -1).replace(/_/g, ' ')
            : '';
          const arbitrary = inner ? hexColor(inner) : null;
          const value =
            arbitrary ??
            (palette.has(rest) && !src.colors.has(rest)
              ? hexColor(palette.get(rest)!)
              : null);
          if (value)
            add(
              colors,
              arbitrary ? `custom-${value.slice(1)}` : rest,
              value,
              `color:${value}`,
            );
          break;
        }
      }
  }
  const group = (type: string, m: Map<string, unknown>) => ({
    $type: type,
    ...Object.fromEntries(
      [...m.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, { $value: v }]),
    ),
  });
  return {
    $description:
      'PROVISIONAL: generated by kit-tools normalize-design from the design tool palette, because inputs/design/tokens.json does not exist. Replace it with the company theme.',
    color: group('color', colors),
    ...(fonts.size ? { font: group('fontFamily', fonts) } : {}),
    ...(radius.size ? { radius: group('dimension', radius) } : {}),
  };
}
