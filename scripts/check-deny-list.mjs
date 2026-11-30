#!/usr/bin/env node
// Fail if any tracked file mentions a term that must never appear in this
// public repo: company or product names, Jira project keys, internal hosts,
// private repo URLs.
//
// Usage: node scripts/check-deny-list.mjs [--root <repo>] [--require]
//
// Terms come from, in order:
//   1. the DENY_LIST environment variable (one term per line), set as a CI secret
//   2. .private/deny-list.txt (gitignored), for local runs and the pre-commit hook
// Blank lines and lines starting with # are ignored. Matching ignores case.
//
// Findings name the file, line and term number, never the term itself, so the
// CI log of a public repo does not leak what it is protecting.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function parseTerms(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.toLowerCase());
}

export function loadTerms(root = ROOT, env = process.env) {
  if (env.DENY_LIST?.trim())
    return { terms: parseTerms(env.DENY_LIST), source: 'DENY_LIST' };
  const file = join(root, '.private', 'deny-list.txt');
  if (existsSync(file))
    return { terms: parseTerms(readFileSync(file, 'utf8')), source: file };
  return { terms: [], source: null };
}

/** Returns findings as { file, line, term } where term is the 1-based term number. */
export function scan(root, terms) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root })
    .toString()
    .split('\0')
    .filter(Boolean);
  const findings = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const buf = readFileSync(path);
    if (buf.includes(0)) continue; // binary
    const lines = buf.toString('utf8').toLowerCase().split('\n');
    lines.forEach((text, i) => {
      terms.forEach((term, t) => {
        if (text.includes(term))
          findings.push({ file, line: i + 1, term: t + 1 });
      });
    });
    // A file name can leak a term too.
    terms.forEach((term, t) => {
      if (file.toLowerCase().includes(term))
        findings.push({ file, line: 0, term: t + 1 });
    });
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { root: { type: 'string' }, require: { type: 'boolean' } },
  });
  const root = values.root ? resolve(values.root) : ROOT;
  const { terms, source } = loadTerms(root);
  if (!terms.length) {
    const required = Boolean(values.require);
    console[required ? 'error' : 'log'](
      'deny-list: no terms (set DENY_LIST or create .private/deny-list.txt)' +
        (required ? '' : '; skipping'),
    );
    process.exit(required ? 1 : 0);
  }
  const findings = scan(root, terms);
  for (const f of findings) {
    console.error(
      `deny-list: ${f.file}${f.line ? `:${f.line}` : ' (file name)'} matches term #${f.term}`,
    );
  }
  if (findings.length) process.exit(1);
  console.log(
    `deny-list: ok (${terms.length} terms from ${source === 'DENY_LIST' ? 'DENY_LIST' : '.private/deny-list.txt'})`,
  );
}
