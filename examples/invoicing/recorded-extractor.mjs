#!/usr/bin/env node
// Stand-in extractor for the invented example: writes the recorded inventory
// for the repo and snapshot, stamped with the pinned commit. A real extractor
// reads the source with a compiler instead (see skills/build-extractor/references/).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    snapshot: { type: 'string' },
    commit: { type: 'string' },
    out: { type: 'string' },
  },
});
const recorded = join(
  import.meta.dirname,
  'recorded',
  values.snapshot,
  'inventory',
  `${basename(values.repo)}.json`,
);
mkdirSync(dirname(values.out), { recursive: true });
writeFileSync(
  values.out,
  readFileSync(recorded, 'utf8').replace('__COMMIT__', values.commit),
);
