// The chat designs preview (D36): src/app/preview/ in the redesign app,
// written from the normalized Phase 5.5 chat designs by the kit's shared
// module scripts/lib/chat-preview.mjs (the plugin's generator writes the same
// files when it makes the app). ci compares the folder byte for byte, and
// the shell's route table must take the preview's routes from the settings
// module, which hands them over only when REDESIGN_PREVIEW_CHAT is true.

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { linksIn, strayFiles } from './api-client.js';
import { UserError } from './io.js';
import { kitRoot } from './kit.js';
import type { Paths } from './paths.js';
import { REDESIGN_APP, redesignWebRecord } from './redesign-web.js';

export interface ChatDesign {
  key: string;
  title: string;
  state: string;
  bodyClass: string;
  html: string;
}

interface PreviewModule {
  PREVIEW_DIR: string;
  PREVIEW_HEADER: string;
  PREVIEW_MARKUP_HEADER: string;
  previewDesigns(read: (rel: string) => string | null): ChatDesign[];
  chatPreviewFiles(
    framework: string,
    designs: ChatDesign[],
  ): Map<string, string>;
  routeTableProblems(
    framework: string,
    read: (rel: string) => string | null,
    where?: string,
  ): string[];
}

/** The shared module, loaded synchronously (it has no imports), so status can use it. */
function previewModule(env: NodeJS.ProcessEnv): PreviewModule {
  const kit = kitRoot(env);
  if (!kit)
    throw new UserError(
      "the kit's files were not found: install the dependencies (npm ci or pnpm install)",
    );
  return createRequire(import.meta.url)(
    join(kit, 'scripts', 'lib', 'chat-preview.mjs'),
  ) as PreviewModule;
}

/** A file's text under a root, or null; a symbolic link is never read through. */
const reader =
  (root: string) =>
  (rel: string): string | null => {
    const path = join(root, rel);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) return null;
    return readFileSync(path, 'utf8');
  };

/**
 * The first symbolic link on the way to a file under a root, its own name
 * left out, or null: chat-preview neither writes nor reads through one.
 */
export function linkOnPath(root: string, rel: string): string | null {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) {
    const sub = parts.slice(0, i).join('/');
    if (lstatSync(join(root, sub), { throwIfNoEntry: false })?.isSymbolicLink())
      return sub;
  }
  return null;
}

export interface ChatPreview {
  /** The folder, relative to the workspace. */
  dir: string;
  designs: ChatDesign[];
  /** The files, relative to the folder. */
  files: Map<string, string>;
  /** Whether a file in the folder was written by chat-preview. */
  written(text: string): boolean;
}

/** What chat-preview writes for the app's framework and the normalized chat designs. */
export function chatPreview(
  paths: Paths,
  framework: string,
  env: NodeJS.ProcessEnv,
): ChatPreview {
  const m = previewModule(env);
  let designs: ChatDesign[];
  let files: Map<string, string>;
  try {
    designs = m.previewDesigns(reader(paths.root));
    files = m.chatPreviewFiles(framework, designs);
  } catch (err) {
    throw new UserError((err as Error).message);
  }
  return {
    dir: `${REDESIGN_APP}/${m.PREVIEW_DIR}`,
    designs,
    files,
    written: (text) =>
      text.startsWith(m.PREVIEW_HEADER) ||
      text.startsWith(m.PREVIEW_MARKUP_HEADER),
  };
}

/**
 * Problems with the preview: its folder must be what chat-preview writes
 * now, and the shell's route table must take its routes. None when the app
 * is not installed or its framework is not recorded (check-redesign-web
 * reports that).
 */
export function chatPreviewDrift(
  paths: Paths,
  env: NodeJS.ProcessEnv,
): string[] {
  const root = paths.root;
  if (!existsSync(join(root, REDESIGN_APP, 'project.json'))) return [];
  const record = redesignWebRecord(root);
  if (!record) return [];
  const m = previewModule(env);
  const fix = `run npx --no kit-tools chat-preview and commit ${REDESIGN_APP}/src/app/preview/ with the change that moved the designs or the kit (ci fails until then)`;
  let preview: ChatPreview;
  try {
    preview = chatPreview(paths, record.framework, env);
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return [`the chat designs preview cannot be written now: ${err.message}`];
  }
  const dir = join(root, preview.dir);
  const routes = m.routeTableProblems(
    record.framework,
    reader(join(root, REDESIGN_APP)),
    `${REDESIGN_APP}/`,
  );
  const link = linkOnPath(root, `${preview.dir}/designs.ts`);
  if (link)
    return [
      `${link} is a symbolic link; ${preview.dir} holds only the files chat-preview writes (D36)`,
      ...routes,
    ];
  const problems: string[] = [];
  for (const [rel, text] of preview.files) {
    const path = join(dir, rel);
    if (linkOnPath(dir, rel)) continue; // linksIn reports it
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) problems.push(`${preview.dir}/${rel} is missing; ${fix}`);
    else if (!stat.isSymbolicLink() && readFileSync(path, 'utf8') !== text)
      problems.push(
        `${preview.dir}/${rel} differs from what chat-preview writes from the normalized chat designs; ${fix}`,
      );
  }
  for (const rel of linksIn(dir))
    problems.push(
      `${preview.dir}/${rel} is a symbolic link; ${preview.dir} holds only the files chat-preview writes (D36)`,
    );
  for (const rel of strayFiles(dir, preview.files))
    problems.push(
      `${preview.dir}/${rel} is not the preview's; ${preview.dir} holds only what chat-preview writes (D36)`,
    );
  return [...problems, ...routes];
}
