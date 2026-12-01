// Every release ships this migration with the release's own version, so
// `nx migrate @graph-rag-kit/nx@<version>` always re-syncs the kit-owned
// files: the init generator again, with the choices kit-install.json holds.
// When the redesign app is installed, its wiring (Tailwind, the theme, the
// lint block, the pinned versions) is put back to this release's too.

import { logger, readJson, type Tree } from '@nx/devkit';
import { initGenerator } from '../generators/init/init';
import { redesignWebGenerator } from '../generators/redesign-web/redesign-web';

export default async function syncKitFiles(tree: Tree) {
  if (!tree.exists('kit-install.json')) {
    logger.warn(
      'graph-rag kit: no kit-install.json, so nothing to sync; run nx g @graph-rag-kit/nx:init',
    );
    return;
  }
  const synced = await initGenerator(tree, {});
  const record = readJson<{ redesignWeb?: unknown }>(tree, 'kit-install.json');
  if (record.redesignWeb && tree.exists('apps/redesign-web/project.json'))
    return redesignWebGenerator(tree, { skills: false });
  return synced;
}
