#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
# Refuse startup if a reinstall removed the ownership-preserving cleanup guard.
grep -Fq 'if (process.env.HF_DISABLE_ORPHAN_CLEANUP === "1") return 0;' tmp/explainer-tools/render/node_modules/hyperframes/dist/chunk-LAOCA3MQ.js || {
  echo 'Renderer lacks the no-orphan-cleanup guard; refusing startup.' >&2
  exit 1
}
export HF_DISABLE_ORPHAN_CLEANUP=1
export HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 HYPERFRAMES_NO_UPDATE_CHECK=1
export HYPERFRAMES_BROWSER_PATH="$(node -e "console.log(require('./scripts/chrome_path.cjs').findChrome())")"
node tmp/explainer-tools/render/node_modules/hyperframes/bin/hyperframes.mjs render "${1:-design/explainer/output/hyperframes}" --output "${2:-design/explainer/output/bounder-motion.mp4}" --fps 30 --quality delivery --workers 1 --strict --no-best-effort --no-browser-gpu --experimental-fast-capture=false
