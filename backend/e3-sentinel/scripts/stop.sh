#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME="$ROOT/.runtime"
CLEAN=0
if [[ "${1:-}" == "--clean" ]]; then
  CLEAN=1
elif [[ $# -gt 0 ]]; then
  echo "Usage: $0 [--clean]" >&2
  exit 1
fi

if [[ ! -d "$RUNTIME" || -L "$RUNTIME" ||
      ! -f "$RUNTIME/.routesnord-e3-owned" ||
      "$(cat "$RUNTIME/.routesnord-e3-owned")" != "routesnord-e3-sentinel-runtime-v1" ]]; then
  echo "No owned E3 runtime found; refusing to stop or clean anything." >&2
  exit 1
fi

failed=0
if [[ -f "$RUNTIME/instances.tsv" ]]; then
  while IFS=$'\t' read -r name port expected_run_id; do
    [[ -n "${port:-}" && -n "${expected_run_id:-}" ]] || continue
    if [[ "$expected_run_id" == "STARTING" ]]; then
      pid_file="$RUNTIME/run/$name.pid"
      pid=""
      [[ -f "$pid_file" ]] && pid="$(cat "$pid_file")"
      expected_cwd="$RUNTIME/data/$name"
      if [[ "$pid" =~ ^[0-9]+$ && -e "/proc/$pid/exe" &&
            "$(basename "$(readlink -f "/proc/$pid/exe")")" == "redis-server" &&
            "$(readlink -f "/proc/$pid/cwd")" == "$(readlink -f "$expected_cwd")" ]]; then
        kill -TERM "$pid"
        for _ in $(seq 1 50); do
          [[ ! -e "/proc/$pid" ]] && break
          sleep 0.1
        done
        if [[ -e "/proc/$pid" ]]; then
          echo "Starting Redis $name (PID $pid) did not stop." >&2
          failed=1
        else
          echo "Stopped owned starting Redis $name on port $port."
        fi
      else
        echo "Could not prove ownership of partially started Redis $name; leaving it untouched." >&2
        failed=1
      fi
      continue
    fi
    actual_run_id="$(redis-cli -h 127.0.0.1 -p "$port" --raw INFO server 2>/dev/null | sed -n 's/^run_id://p' | tr -d '\r' || true)"
    if [[ -z "$actual_run_id" ]]; then
      continue
    fi
    if [[ "$actual_run_id" != "$expected_run_id" ]]; then
      echo "Port $port now belongs to a different Redis process; leaving it untouched." >&2
      failed=1
      continue
    fi
    redis-cli -h 127.0.0.1 -p "$port" SHUTDOWN NOSAVE >/dev/null 2>&1 || true
    for _ in $(seq 1 50); do
      if ! redis-cli -h 127.0.0.1 -p "$port" PING >/dev/null 2>&1; then break; fi
      sleep 0.1
    done
    if redis-cli -h 127.0.0.1 -p "$port" PING >/dev/null 2>&1; then
      echo "Redis $name on port $port did not stop." >&2
      failed=1
    else
      echo "Stopped owned Redis $name on port $port."
    fi
  done < "$RUNTIME/instances.tsv"
fi

if [[ "$failed" -ne 0 ]]; then
  echo "Some processes were left untouched for safety; runtime directory retained." >&2
  exit 1
fi

if [[ "$CLEAN" -eq 1 ]]; then
  rm -rf -- "$RUNTIME"
  echo "Removed owned E3 runtime directory."
fi
