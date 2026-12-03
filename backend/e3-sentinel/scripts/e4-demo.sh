#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="$(cd "$ROOT/../.." && pwd)"
RUNS=2
mkdir -p "$ROOT/reports"
active=0

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  if [[ "$active" -eq 1 ]]; then
    "$ROOT/scripts/stop.sh" --clean || exit_code=1
  fi
  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for trial in $(seq 1 "$RUNS"); do
  report="$ROOT/reports/e4-cap-pacelc-$(date -u +%Y%m%dT%H%M%S%N)-trial-${trial}.json"
  "$ROOT/scripts/start.sh"
  active=1
  (
    cd "$PROJECT/backend"
    E3_SENTINEL_RUNTIME="$ROOT/.runtime" \
      E4_SENTINEL_REPORT="$report" \
      E4_SENTINEL_INTEGRATION=1 \
      node --test test/e4CapPacelc.test.js
  )
  "$ROOT/scripts/stop.sh" --clean
  active=0
done

echo "E4 completed $RUNS isolated repetitions. Reports: $ROOT/reports/e4-cap-pacelc-*.json"
