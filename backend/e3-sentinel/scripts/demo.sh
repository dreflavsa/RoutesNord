#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$ROOT/reports"
REPORT="$ROOT/reports/e3-sentinel-$(date -u +%Y%m%dT%H%M%S%N).json"
cleanup() {
  "$ROOT/scripts/stop.sh" --clean
}
trap cleanup EXIT

"$ROOT/scripts/start.sh"
cd "$ROOT/.."
E3_SENTINEL_RUNTIME="$ROOT/.runtime" E3_SENTINEL_REPORT="$REPORT" E3_SENTINEL_INTEGRATION=1 node --test test/e3Sentinel.test.js
