// A small parser for the JavaScript object literal in Stitch's
// `tailwind.config = {...}` script: unquoted keys, single or double quotes,
// trailing commas and comments. It never evaluates anything; a function call,
// a variable or a template with ${} is an error.

export class LiteralError extends Error {}

export type Literal =
  string | number | boolean | null | Literal[] | { [key: string]: Literal };

export function parseObjectLiteral(text: string, allowRest = false): Literal {
  let i = 0;
  const fail = (what: string): never => {
    const line = text.slice(0, i).split('\n').length;
    throw new LiteralError(`${what} at line ${line}`);
  };
  const skip = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith('//', i)) {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        if (end < 0) fail('unclosed comment');
        i = end + 2;
      } else return;
    }
  };
  const string = (): string => {
    const q = text[i++];
    let out = '';
    while (i < text.length && text[i] !== q) {
      if (text[i] === '\\') {
        const c = text[i + 1];
        out += c === 'n' ? '\n' : c === 't' ? '\t' : c;
        i += 2;
      } else {
        if (q === '`' && text.startsWith('${', i))
          fail('template substitution');
        out += text[i++];
      }
    }
    if (text[i] !== q) fail('unclosed string');
    i++;
    return out;
  };
  const word = (): string => {
    const m = text.slice(i).match(/^[A-Za-z_$][\w$-]*|^\d[\w.]*/);
    if (!m) fail(`unexpected "${text[i] ?? 'end'}"`);
    i += m![0].length;
    return m![0];
  };
  const value = (): Literal => {
    skip();
    const c = text[i];
    if (c === '{') {
      i++;
      const obj: Record<string, Literal> = {};
      for (;;) {
        skip();
        if (text[i] === '}') {
          i++;
          return obj;
        }
        const key = /["'`]/.test(text[i]) ? string() : word();
        skip();
        if (text[i] !== ':') fail(`expected ":" after ${key}`);
        i++;
        obj[key] = value();
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') fail('expected "," or "}"');
      }
    }
    if (c === '[') {
      i++;
      const arr: Literal[] = [];
      for (;;) {
        skip();
        if (text[i] === ']') {
          i++;
          return arr;
        }
        arr.push(value());
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail('expected "," or "]"');
      }
    }
    if (c === '"' || c === "'" || c === '`') return string();
    const m = text.slice(i).match(/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
    if (m) {
      i += m[0].length;
      return Number(m[0]);
    }
    const w = word();
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null' || w === 'undefined') return null;
    return fail(
      `"${w}" is code, not a value; only plain values can be read safely`,
    );
  };
  const v = value();
  skip();
  if (text[i] === ';') i++;
  skip();
  if (!allowRest && i < text.length) fail('unexpected text after the value');
  return v;
}

/** The value assigned in `tailwind.config = {...}`, or null when the script assigns none. */
export function tailwindConfigIn(script: string): Literal | null {
  const m = script.match(/tailwind\.config\s*=\s*/);
  if (!m) return null;
  return parseObjectLiteral(script.slice(m.index! + m[0].length), true);
}
