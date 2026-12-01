// Phase 7, the sample app: the build-time settings module and the wiring
// check for apps/redesign-web.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { parseEnv } from 'node:util';
import { type Command, report, str } from '../lib/command.js';
import { UserError } from '../lib/io.js';
import {
  REDESIGN_APP,
  redesignWebDrift,
  wiringModule,
} from '../lib/redesign-web.js';

export const redesignEnvCommand: Command = {
  name: 'redesign-env',
  summary:
    "Write the redesign app's build-time settings (REDESIGN_SHOW_DISCLAIMER_BANNER) from the environment, then .env; the app's redesign-env target runs it",
  usage: `[--out ${REDESIGN_APP}/src/redesign-env.ts]`,
  options: { out: { type: 'string' } },
  async run(ctx) {
    const w = await wiringModule(ctx.env);
    const rel = str(ctx, 'out') ?? `${REDESIGN_APP}/${w.ENV_MODULE}`;
    const out = isAbsolute(rel) ? rel : join(ctx.paths.root, rel);
    const dotenv = join(ctx.paths.root, '.env');
    // The environment wins over .env, as when Nx loads .env for a task.
    const env: NodeJS.ProcessEnv = {
      ...(existsSync(dotenv) ? parseEnv(readFileSync(dotenv, 'utf8')) : {}),
      ...Object.fromEntries(
        Object.entries(ctx.env).filter(([, v]) => v !== undefined),
      ),
    };
    let text: string;
    try {
      text = w.envModule(env);
    } catch (err) {
      throw new UserError((err as Error).message);
    }
    // Unchanged settings leave the file alone, so builds stay cached.
    if (!existsSync(out) || readFileSync(out, 'utf8') !== text) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, text);
    }
    ctx.out(`redesign-env: ${rel}`);
    return 0;
  },
};

export const checkRedesignWebCommand: Command = {
  name: 'check-redesign-web',
  summary:
    "Check the redesign app's wiring (Tailwind, theme import, the lint block as written and as ESLint applies it, the Angular DevTools switch, pinned versions) against the installed kit",
  usage: '',
  async run(ctx) {
    return report(
      ctx,
      'check-redesign-web',
      await redesignWebDrift(ctx.paths.root, ctx.env),
    );
  },
};
