#!/usr/bin/env bash
# Entry point for agents and people: checks the Node version, then runs the
# installer. All arguments pass through; run with no arguments for usage.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "install-skills: Node.js 24 or newer is required and was not found" >&2
  exit 1
fi
major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 24 ]; then
  echo "install-skills: Node.js 24 or newer is required (found $(node -v))" >&2
  exit 1
fi
if ! command -v git >/dev/null 2>&1; then
  echo "install-skills: git is required and was not found" >&2
  exit 1
fi

exec node "$here/install-skills.mjs" "$@"
