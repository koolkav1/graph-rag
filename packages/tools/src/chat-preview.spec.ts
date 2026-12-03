// The chat designs preview (D36): the allowlist the designs' markup goes
// through, the files chat-preview writes for each framework, the check ci
// runs, and the settings module that hands the shell its routes or none.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from './cli.js';
import { chatPreviewDrift } from './lib/chat-preview.js';
import { kitRoot } from './lib/kit.js';
import { normalizeHtml } from './lib/normalize.js';
import { Paths } from './lib/paths.js';
import { parseTokens } from './lib/tokens.js';
import { EXAMPLE } from './testing.js';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORDED = join(EXAMPLE, 'recorded', 'redesign', 'chat');
const PREVIEW = 'apps/redesign-web/src/app/preview';

interface PreviewModule {
  cleanMarkup(markup: string): string;
  cleanDesign(html: string): { bodyClass: string; html: string };
  ROUTE_TABLES: Record<string, string>;
}
interface WiringModule {
  envModule(env: NodeJS.ProcessEnv, framework?: string): string;
}
const kitModule = async <T>(rel: string) =>
  (await import(
    pathToFileURL(join(kitRoot()!, 'scripts', 'lib', rel)).href
  )) as T;

let root: string;
const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, '--root', root], process.env, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    all: [...out, ...err].join('\n'),
  };
}

const ROUTE_TABLE: Record<string, string> = {
  angular:
    "import { Route } from '@angular/router';\nimport { previewRoutes } from '../redesign-env';\n\nexport const appRoutes: Route[] = [...previewRoutes];\n",
  react:
    "import { previewRoutes } from '../redesign-env';\n\nexport const routes = [...previewRoutes];\n",
  vue: "import { previewRoutes } from '../redesign-env';\n\nexport const routes = [...previewRoutes];\n",
};

/** An installed app and the example's chat brief, with the given designs normalized. */
function workspace(framework: string, designs: string[]) {
  mkdirSync(join(REPO_ROOT, 'tmp'), { recursive: true });
  root = mkdtempSync(join(REPO_ROOT, 'tmp', 'chat-preview-'));
  write('apps/redesign-web/project.json', '{ "name": "redesign-web" }\n');
  write(
    'kit-install.json',
    JSON.stringify({ redesignWeb: { framework, state: 'none' } }),
  );
  const table = {
    angular: 'src/app/app.routes.ts',
    react: 'src/app/routes.tsx',
    vue: 'src/router/index.ts',
  }[framework];
  if (table) write(`apps/redesign-web/${table}`, ROUTE_TABLE[framework]!);
  write(
    'redesign/chat/brief.json',
    readFileSync(join(RECORDED, 'brief.json'), 'utf8'),
  );
  const tokens = parseTokens(
    readFileSync(join(EXAMPLE, 'design', 'tokens.json'), 'utf8'),
  ).tokens;
  for (const key of designs) {
    const { html, report } = normalizeHtml({
      html: readFileSync(join(RECORDED, 'stitch', key, 'source.html'), 'utf8'),
      tokens,
      themeHref: '../../../theme.css',
    });
    write(`redesign/chat/designs/${key}/normalized.html`, html);
    write(
      `redesign/chat/designs/${key}/normalize.json`,
      JSON.stringify(report),
    );
  }
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('the allowlist the designs go through', () => {
  it('keeps the markup a design draws, and nothing that runs or fetches', async () => {
    const { cleanMarkup } = await kitModule<PreviewModule>('chat-preview.mjs');
    const cases: [string, string][] = [
      ['<img src=x onerror=alert(1)>', '<img>'],
      ['<a href="javascript:alert(1)">x</a>', 'x'],
      [
        '<svg viewBox="0 0 1 1"><script>alert(1)</script><path d="M0 0"/></svg>',
        '<svg viewbox="0 0 1 1"><path d="M0 0"></path></svg>',
      ],
      [
        '<p style="x" onclick="y" class="a  b">t &amp; u & v < w</p>',
        '<p class="a b">t &amp; u &amp; v &lt; w</p>',
      ],
      ['<style>p{}</style><div><span>open', '<div><span>open</span></div>'],
      ['<math><mi>x</mi></math><p>ok</p>', '<p>ok</p>'],
      [
        '<textarea><script>x</script></textarea>',
        '<textarea>&lt;script&gt;x&lt;/script&gt;</textarea>',
      ],
      [
        '<svg><rect fill="url(#a)" x="1"/><foreignObject><p>q</p></foreignObject></svg>',
        '<svg><rect x="1"></rect>q</svg>',
      ],
      ["<p title='a\"b' onmouseover=1>z</p>", '<p title="a&quot;b">z</p>'],
      ['<scr<script>ipt>alert(1)</script>', 'ipt&gt;alert(1)'],
      ['<img src="data:image/svg+xml;base64,AAA" alt="i">', '<img alt="i">'],
      [
        '<img src="data:image/png;base64,AAAA" alt="i">',
        '<img src="data:image/png;base64,AAAA" alt="i">',
      ],
      ['<img src="https://images.example.test/a.png">', '<img>'],
      ['<iframe srcdoc="<script>x</script>"></iframe>after', 'after'],
      [
        '<form action="/x"><input name="q" value="1"></form>',
        '<input value="1">',
      ],
      [
        '<button formaction="/x" type="button">b</button>',
        '<button type="button">b</button>',
      ],
      [
        '<div id="a" tabindex="0" data-x="1" aria-label="L">d</div>',
        '<div aria-label="L">d</div>',
      ],
      ['<!-- <script>x</script> --><p>c</p>', '<p>c</p>'],
      ['<template><img src=x onerror=y></template>t', 't'],
      ['<p>a</div>b</p>', '<p>ab</p>'],
      ['<svg><use href="#x"/></svg>', '<svg></svg>'],
      // A void element dropped without its slash holds nothing back.
      ['<p>a</p><meta charset="utf-8"><p>b</p>', '<p>a</p><p>b</p>'],
      ['<link rel="stylesheet" href="x.css"><main>m</main>', '<main>m</main>'],
      ['<script/>alert(1)</script><p>k</p>', '<p>k</p>'],
      ['<!-->x<!--->y', 'xy'],
      // Classes that fetch, or reach past their element, are dropped.
      [
        '<div class="bg-[url(https://images.example.test/a.png)] p-2">d</div>',
        '<div class="p-2">d</div>',
      ],
      [
        '<div class="[&_p]:mt-2 [body:has(nav)]:hidden !static p-1">d</div>',
        '<div class="!static p-1">d</div>',
      ],
      [
        '<svg><g transform="translate(2 3) rotate(45)"><path d="M0 0"/></g></svg>',
        '<svg><g transform="translate(2 3) rotate(45)"><path d="M0 0"></path></g></svg>',
      ],
      ['<svg><g transform="url(#x)"></g></svg>', '<svg><g></g></svg>'],
      // Closed where a browser would close it, so no end tag reaches the box.
      [
        '<ul><li><div><li>x</li></div></li></ul><p>after</p>',
        '<ul><li><div></div></li><li>x</li></ul><p>after</p>',
      ],
      ['<p>a<p>b', '<p>a</p><p>b</p>'],
      ['<p>a<div>b</div>', '<p>a</p><div>b</div>'],
      [
        '<button>a<div><button>b</button></div></button>',
        '<button>a<div></div></button><button>b</button>',
      ],
      [
        '<table>loose<tr><td>c</td></tr></table>',
        '<table><tbody><tr><td>c</td></tr></tbody></table>',
      ],
      [
        '<select><option>a<option>b<div>c</div></select>',
        '<select><option>a</option><option>bc</option></select>',
      ],
      ['<dialog open><p>d</p></dialog>', '<dialog open=""><p>d</p></dialog>'],
    ];
    for (const [input, want] of cases)
      expect(cleanMarkup(input), input).toBe(want);
  });

  it('takes the body and its classes from a whole document', async () => {
    const { cleanDesign } = await kitModule<PreviewModule>('chat-preview.mjs');
    const design = cleanDesign(
      '<!DOCTYPE html><html><head><link rel="stylesheet" href="x.css"><style>b{}</style></head><body class="bg-surface-page  font-body"><main>m</main></body></html>',
    );
    expect(design).toEqual({
      bodyClass: 'bg-surface-page font-body',
      html: '<main>m</main>',
    });
  });
});

describe('chat-preview and check-chat-preview', () => {
  it.each(['angular', 'react', 'next', 'vue'])(
    'writes the preview for %s from the normalized designs, which ci then holds',
    async (framework) => {
      workspace(framework, ['chat-open', 'chat-result-bug']);
      const first = await run('chat-preview');
      expect(first.code, first.err).toBe(0);
      expect(first.out).toContain(
        `chat-preview: ${PREVIEW} (${framework}): 2 designs;`,
      );
      const designs = read(`${PREVIEW}/designs.ts`);
      // In the brief's order, with the markup cleaned and the body's classes.
      expect(designs.indexOf('"chat-open"')).toBeLessThan(
        designs.indexOf('"chat-result-bug"'),
      );
      expect(designs).toContain(
        'bodyClass: "bg-surface-page font-body text-text-body"',
      );
      expect(designs).toContain('max-w-[420px]');
      expect(designs).not.toMatch(/<script|<link|<style|fonts\.googleapis/);
      expect((await run('check-chat-preview')).code).toBe(0);
      expect((await run('chat-preview')).out).toContain('unchanged');
      if (framework === 'next') {
        expect(
          existsSync(join(root, PREVIEW, 'chat', '[design]', 'page.tsx')),
        ).toBe(true);
        expect(read(`${PREVIEW}/chat/page.tsx`)).toContain(
          'if (!redesignEnv.previewChat) notFound();',
        );
      } else {
        expect(read(`${PREVIEW}/off.ts`)).toContain('= [];');
      }

      // An edit, a stray file and a link fail; chat-preview puts its own
      // files back and leaves a person's.
      write(`${PREVIEW}/designs.ts`, `${designs}// edited\n`);
      write(`${PREVIEW}/extra.ts`, 'export const x = 1;\n');
      symlinkSync(
        join(root, 'kit-install.json'),
        join(root, PREVIEW, 'linked.ts'),
      );
      const drift = chatPreviewDrift(new Paths(root), process.env);
      expect(drift.join('\n')).toContain(
        `${PREVIEW}/designs.ts differs from what chat-preview writes`,
      );
      expect(drift.join('\n')).toContain(
        `${PREVIEW}/extra.ts is not the preview's`,
      );
      expect(drift.join('\n')).toContain(
        `${PREVIEW}/linked.ts is a symbolic link`,
      );
      rmSync(join(root, PREVIEW, 'linked.ts'));
      const again = await run('chat-preview');
      expect(again.err).toContain(
        `${PREVIEW}/extra.ts was not written by chat-preview`,
      );
      expect(read(`${PREVIEW}/designs.ts`)).toBe(designs);
      rmSync(join(root, PREVIEW, 'extra.ts'));
      expect((await run('check-chat-preview')).code).toBe(0);

      // A design normalized later is behind until chat-preview runs again.
      workspaceAdd('chat-error');
      expect((await run('check-chat-preview')).all).toContain(
        `${PREVIEW}/designs.ts differs`,
      );
    },
  );

  it('fails when the shell does not take the routes from the settings module', async () => {
    workspace('angular', ['chat-open']);
    await run('chat-preview');
    const table = 'apps/redesign-web/src/app/app.routes.ts';
    const missing = `${table} does not add the preview's routes`;
    write(
      table,
      "import { Route } from '@angular/router';\n\nexport const appRoutes: Route[] = [];\n",
    );
    expect((await run('check-chat-preview')).all).toContain(missing);
    // Written in a comment only, it is not there.
    write(
      table,
      "import { Route } from '@angular/router';\n// import { previewRoutes } from '../redesign-env'; ...previewRoutes\n\nexport const appRoutes: Route[] = [];\n",
    );
    expect((await run('check-chat-preview')).all).toContain(missing);
    rmSync(join(root, table));
    expect((await run('check-chat-preview')).all).toContain(
      `${table} is missing or a symbolic link`,
    );
  });

  it('reports a framework it does not know, and ci goes on', async () => {
    workspace('svelte', ['chat-open']);
    const check = await run('check-chat-preview');
    expect(check.code).toBe(1);
    expect(check.all).toContain('svelte, is not one chat-preview knows');
    const ci = await run('ci');
    // The other gates still run, and ci sums them up.
    expect(ci.all).toContain(
      'check-chat-preview: the chat designs preview cannot be written now',
    );
    expect(ci.all).toMatch(/ci: FAILED \(\d+ problems\)/);
    const write = await run('chat-preview');
    expect(write.code).not.toBe(0);
    expect(write.err).not.toContain('    at ');
  });

  it('neither writes nor reads through a symbolic link to a folder', async () => {
    workspace('next', ['chat-open']);
    const outside = mkdtempSync(
      join(REPO_ROOT, 'tmp', 'chat-preview-outside-'),
    );
    try {
      mkdirSync(join(root, 'apps/redesign-web/src/app'), { recursive: true });
      symlinkSync(outside, join(root, PREVIEW));
      const written = await run('chat-preview');
      expect(written.code).not.toBe(0);
      expect(written.err).toContain(`${PREVIEW} is a symbolic link`);
      expect(existsSync(join(outside, 'designs.ts'))).toBe(false);
      expect((await run('check-chat-preview')).all).toContain(
        `${PREVIEW} is a symbolic link`,
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('writes an empty preview before any design is normalized, and leaves out an unmapped one', async () => {
    workspace('next', ['chat-open']);
    const record = JSON.parse(
      read('redesign/chat/designs/chat-open/normalize.json'),
    );
    write(
      'redesign/chat/designs/chat-open/normalize.json',
      JSON.stringify({
        ...record,
        unmapped: [{ what: 'colour', value: '#123456' }],
      }),
    );
    expect((await run('chat-preview')).out).toContain('0 designs');
    expect(read(`${PREVIEW}/designs.ts`)).toContain(
      'export const CHAT_DESIGNS: readonly ChatDesign[] = Object.freeze([]);',
    );
    // Next.js builds a page per design, so with none there is no [design] page.
    expect(existsSync(join(root, PREVIEW, 'chat', '[design]'))).toBe(false);
    expect((await run('check-chat-preview')).code).toBe(0);
  });

  it('writes a data module TypeScript accepts', async () => {
    workspace('react', ['chat-open', 'chat-result-bug', 'chat-closed']);
    await run('chat-preview');
    const file = join(root, PREVIEW, 'designs.ts');
    const program = ts.createProgram([file], {
      strict: true,
      noUncheckedIndexedAccess: true,
      noUnusedLocals: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2022.d.ts'],
      types: [],
      noEmit: true,
    });
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    ).toEqual([]);
  });
});

/** Normalize one more of the recorded designs into the current workspace. */
function workspaceAdd(key: string) {
  const tokens = parseTokens(
    readFileSync(join(EXAMPLE, 'design', 'tokens.json'), 'utf8'),
  ).tokens;
  const { html, report } = normalizeHtml({
    html: readFileSync(join(RECORDED, 'stitch', key, 'source.html'), 'utf8'),
    tokens,
    themeHref: '../../../theme.css',
  });
  write(`redesign/chat/designs/${key}/normalized.html`, html);
  write(`redesign/chat/designs/${key}/normalize.json`, JSON.stringify(report));
}

describe('the settings module (REDESIGN_PREVIEW_CHAT)', () => {
  it('hands the shell the preview routes only when the setting is true', async () => {
    const w = await kitModule<WiringModule>('redesign-web.mjs');
    for (const framework of ['angular', 'react', 'vue']) {
      expect(w.envModule({}, framework)).toContain(
        "export { previewRoutes } from './app/preview/off';",
      );
      expect(
        w.envModule({ REDESIGN_PREVIEW_CHAT: 'true' }, framework),
      ).toContain("export { previewRoutes } from './app/preview/routes';");
    }
    // Next.js's pages read the setting; no routes to hand over.
    const next = w.envModule({ REDESIGN_PREVIEW_CHAT: 'true' }, 'next');
    expect(next).toContain('previewChat: true,');
    expect(next).not.toContain('previewRoutes');
    expect(() =>
      w.envModule({ REDESIGN_PREVIEW_CHAT: 'yes' }, 'react'),
    ).toThrow('REDESIGN_PREVIEW_CHAT must be true or false');
  });
});
