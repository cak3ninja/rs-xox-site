#!/usr/bin/env bash
# Builds rs-synth for the web and copies the module into the site.
# RS_SYNTH_DIR: the rs-synth checkout (default: ../rs-synth next to this repo).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RS_SYNTH_DIR="${RS_SYNTH_DIR:-$ROOT/../rs-synth}"

make -C "$RS_SYNTH_DIR" web

mkdir -p "$ROOT/wasm"
cp "$RS_SYNTH_DIR/target/wasm32-unknown-unknown/web/rs_synth.wasm" "$ROOT/wasm/rs_synth.wasm"

# The commit the module was built from; -dirty if rs-synth had uncommitted changes (untracked files such as docs do not count).
version="$(git -C "$RS_SYNTH_DIR" rev-parse HEAD)"
if [ -n "$(git -C "$RS_SYNTH_DIR" status --porcelain --untracked-files=no)" ]; then
  version="$version-dirty"
fi
echo "$version" > "$ROOT/.rs-synth"

echo "wasm/rs_synth.wasm: $(wc -c < "$ROOT/wasm/rs_synth.wasm" | tr -d ' ') bytes, rs-synth $version"
