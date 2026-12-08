#!/usr/bin/env bash
set -euo pipefail


root=$(cd "$(dirname "$0")/.." && pwd)
grep -q '"name": "template-dms-adonis"' "$root/package.json" || exit 0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

if [ $# -ge 1 ]; then
  source_root=$1
else
  source_root="$work/source"
  git clone --quiet --depth 1 https://github.com/AntelopeJS/template-dms-demo.git "$source_root"
fi

mkdir -p "$work/before/scripts" "$work/before/demo"
cp "$root/scripts/sync-demo.sh" "$work/before/scripts/"
(cd "$root" && git ls-files -z --cached --others --exclude-standard demo) |
  rsync -a --from0 --files-from=- "$root/" "$work/before/"
cp -a "$work/before" "$work/after"

"$work/after/scripts/sync-demo.sh" "$source_root"

if ! diff -r -q "$work/before/demo" "$work/after/demo"; then
  echo "demo/ differs from template-dms-demo main: run pnpm demo:sync <template-dms-demo checkout> and commit the result" >&2
  exit 1
fi
