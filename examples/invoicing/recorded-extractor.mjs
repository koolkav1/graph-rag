#!/usr/bin/env node
// Stand-in extractor for the invented example: writes the recorded inventory
// for the repo and snapshot, stamped with the pinned commit. A real extractor
// reads the source with a compiler instead (see skills/build-extractor/references/).
// Once tools/extract-<repo>/writes-types exists in the capabilities repo
// (the run's working directory), it stands in for an extractor extended to
// write the type shapes: the recorded types and params, when there are any.
// --types does the same. Likewise tools/extract-<repo>/writes-data (or
// --data) stands in for an extractor extended to write the database and
// runtime sections (Phase 8).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    snapshot: { type: 'string' },
    commit: { type: 'string' },
    out: { type: 'string' },
    types: { type: 'boolean' },
    data: { type: 'boolean' },
  },
});
const recorded = (kind) =>
  join(
    import.meta.dirname,
    'recorded',
    values.snapshot,
    kind,
    `${basename(values.repo)}.json`,
  );
const inventory = JSON.parse(
  readFileSync(recorded('inventory'), 'utf8').replace(
    '__COMMIT__',
    values.commit,
  ),
);
const extended =
  values.types ||
  existsSync(join('tools', `extract-${basename(values.repo)}`, 'writes-types'));
if (extended && existsSync(recorded('types'))) {
  const { types, params } = JSON.parse(readFileSync(recorded('types'), 'utf8'));
  inventory.extractor = {
    ...inventory.extractor,
    version: `${inventory.extractor.version}+types`,
  };
  inventory.types = types;
  for (const endpoint of inventory.endpoints ?? [])
    if (params[endpoint.action_symbol])
      endpoint.params = params[endpoint.action_symbol];
}
const withData =
  values.data ||
  existsSync(join('tools', `extract-${basename(values.repo)}`, 'writes-data'));
if (withData && existsSync(recorded('contract-facts'))) {
  const { database, runtime } = JSON.parse(
    readFileSync(recorded('contract-facts'), 'utf8'),
  );
  inventory.extractor = {
    ...inventory.extractor,
    version: `${inventory.extractor.version}+data`,
  };
  inventory.database = database;
  if (runtime) inventory.runtime = runtime;
}
mkdirSync(dirname(values.out), { recursive: true });
writeFileSync(values.out, `${JSON.stringify(inventory, null, 2)}\n`);
