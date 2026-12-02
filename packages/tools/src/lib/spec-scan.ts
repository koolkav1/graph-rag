// Reading a Playwright spec as check-conversion does (D36): comments
// blanked, string contents masked, and the `test(...)` calls found with the
// code of each call, so a comment, a string or a helper between two tests
// counts for nothing.

/** Characters after which a `/` starts a regular expression, not a division. */
const BEFORE_REGEX = new Set([...'(,=:[!&|?{};+-*%<>~^', '']);

export interface Scanned {
  /** The text with comments blanked; same length, newlines kept. */
  code: string;
  /** The same, with the contents of strings, templates and regular expressions blanked too. */
  masked: string;
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ');

/** Blanks comments, and in `masked` also string, template and regex contents. */
export function scan(text: string): Scanned {
  let code = '';
  let masked = '';
  let i = 0;
  let last = '';
  const push = (c: string, m = c) => {
    code += c;
    masked += m;
    if (!/\s/.test(c)) last = c;
  };
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end;
      const b = blank(text.slice(i, stop));
      code += b;
      masked += b;
      i = stop;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      const b = blank(text.slice(i, stop));
      code += b;
      masked += b;
      i = stop;
      continue;
    }
    const regex =
      c === '/' &&
      (BEFORE_REGEX.has(last) ||
        /\b(return|typeof|case|in|of|new|delete|void|throw)\s*$/.test(code));
    if (c === "'" || c === '"' || c === '`' || regex) {
      const close = c;
      let j = i + 1;
      let inClass = false;
      while (j < text.length) {
        const d = text[j]!;
        if (d === '\\') {
          j += 2;
          continue;
        }
        if (regex && d === '[') inClass = true;
        else if (regex && d === ']') inClass = false;
        else if (d === close && !inClass) break;
        else if (d === '\n' && close !== '`') break;
        j++;
      }
      const literal = text.slice(i, Math.min(j + 1, text.length));
      code += literal;
      masked +=
        close +
        blank(literal.slice(1, -1)) +
        (literal.length > 1 ? literal.at(-1) : '');
      last = close;
      i = j + 1;
      continue;
    }
    push(c);
    i++;
  }
  return { code, masked };
}

/** The value of the string literal starting at `at` in `code`, or null. */
function stringAt(code: string, at: number): string | null {
  const quote = code[at];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let out = '';
  for (let j = at + 1; j < code.length; j++) {
    const d = code[j]!;
    if (d === '\\') {
      out += code[j + 1] ?? '';
      j++;
      continue;
    }
    if (d === quote) return out;
    if (quote === '`' && d === '$' && code[j + 1] === '{') return null;
    out += d;
  }
  return null;
}

/** The index of the parenthesis that closes the one at `open`, in masked text. */
function closing(masked: string, open: number): number {
  let depth = 0;
  for (let j = open; j < masked.length; j++) {
    if (masked[j] === '(') depth++;
    else if (masked[j] === ')' && --depth === 0) return j;
  }
  return masked.length - 1;
}

export interface SpecTest {
  /** The test's title, or null when it is not a plain string. */
  title: string | null;
  /** `only`, `skip`, `fixme` or `fail` after `test.`, if any. */
  modifier: string | null;
  /** The code of the call, comments blanked. */
  body: string;
  /** The same, strings masked. */
  masked: string;
}

/** Every `test(...)` call that is not inside another, with its code. */
export function specTests(text: string): SpecTest[] {
  const { code, masked } = scan(text);
  const out: SpecTest[] = [];
  let after = -1;
  for (const m of masked.matchAll(
    /(^|[^.\w$])test\s*(?:\.\s*(only|skip|fixme|fail)\s*)?\(/g,
  )) {
    const start = m.index! + m[1]!.length;
    if (start <= after) continue;
    const open = m.index! + m[0]!.length - 1;
    const end = closing(masked, open);
    after = end;
    let first = open + 1;
    while (/\s/.test(code[first] ?? '')) first++;
    out.push({
      title: stringAt(code, first),
      modifier: m[2] ?? null,
      body: code.slice(start, end + 1),
      masked: masked.slice(start, end + 1),
    });
  }
  return out;
}

/** Ways a spec can keep a test from running or turn its result round, outside a test's own modifier. */
export function skipMarkers(text: string): string[] {
  const { masked } = scan(text);
  const found: string[] = [];
  const rules: [RegExp, string][] = [
    [
      /\b(test|describe)\s*\.\s*describe\s*\.\s*(only|skip|fixme)\b/,
      'test.describe.skip, fixme or only',
    ],
    [/\bdescribe\s*\.\s*configure\b/, 'test.describe.configure'],
    [
      /\btest\s*\.\s*(skip|fixme|fail)\s*\(\s*(\)|[^'"`\s])/,
      'test.skip, fixme or fail inside a test or hook',
    ],
    [/\btestInfo\s*\.\s*(skip|fixme|fail)\b/, 'testInfo.skip, fixme or fail'],
    [/\btest\s*\.\s*extend\b/, 'test.extend'],
    [
      /\b(const|let|var|function|class)\s+(test|mockApi|expect)\b/,
      'a local test, mockApi or expect',
    ],
    [
      /\bas\s+(test|mockApi|expect)\b/,
      'test, mockApi or expect imported under another name',
    ],
  ];
  for (const [pattern, what] of rules)
    if (pattern.test(masked)) found.push(what);
  return found;
}
