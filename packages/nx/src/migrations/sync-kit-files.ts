// Every release ships this migration with the release's own version, so
// `nx migrate @graph-rag-kit/nx@<version>` always re-syncs the kit-owned
// files: the init generator again, with the choices kit-install.json holds.

import { logger, type Tree } from '@nx/devkit';
import { initGenerator } from '../generators/init/init';

export default async function syncKitFiles(tree: Tree) {
  if (!tree.exists('kit-install.json')) {
    logger.warn(
      'graph-rag kit: no kit-install.json, so nothing to sync; run nx g @graph-rag-kit/nx:init',
    );
    return;
  }
  return initGenerator(tree, {});
}
