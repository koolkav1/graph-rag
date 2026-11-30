// Before the end-to-end tests: start a local npm registry (Verdaccio),
// version the plugin 0.0.0-e2e, build it and publish it there, so the tests
// install it exactly as a capabilities repo would. package.json is put back
// afterwards; nothing is committed.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startLocalRegistry } from '@nx/js/plugins/jest/local-registry';
import { releasePublish, releaseVersion } from 'nx/release';

let stop: (() => void) | undefined;
const root = join(import.meta.dirname, '..', '..', '..');
const pkgJson = join(root, 'packages', 'nx', 'package.json');

export async function setup() {
  stop = await startLocalRegistry({
    localRegistryTarget: 'kit:local-registry',
    storage: './tmp/local-registry/storage',
    verbose: false,
  });
  const original = readFileSync(pkgJson, 'utf8');
  try {
    await releaseVersion({
      specifier: '0.0.0-e2e',
      projects: ['nx'],
      stageChanges: false,
      gitCommit: false,
      gitTag: false,
      firstRelease: true,
      versionActionsOptionsOverrides: { skipLockFileUpdate: true },
    });
    // The build stamps the sync migration with the version, so build after it.
    execFileSync('npx', ['nx', 'run', 'nx:build', '--skip-nx-cache'], {
      cwd: root,
      stdio: 'inherit',
    });
    const results = await releasePublish({
      projects: ['nx'],
      tag: 'e2e',
      firstRelease: true,
    });
    if (Object.values(results).some((r) => r.code !== 0))
      throw new Error(
        'publishing @graph-rag-kit/nx to the local registry failed',
      );
  } finally {
    writeFileSync(pkgJson, original);
  }
}

export function teardown() {
  stop?.();
}
