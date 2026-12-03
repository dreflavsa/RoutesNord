#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME="$ROOT/.runtime"
CONFIG="$ROOT/config"
PORTS=(16379 16380 26379 26380 26381)

for binary in redis-server redis-cli; do
  command -v "$binary" >/dev/null 2>&1 || {
    echo "Missing required binary: $binary" >&2
    exit 1
  }
done

if [[ -e "$RUNTIME" || -L "$RUNTIME" ]]; then
  echo "Refusing to overwrite existing runtime path: $RUNTIME" >&2
  exit 1
fi

for port in "${PORTS[@]}"; do
  if (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1; then
    echo "Refusing to use occupied port $port." >&2
    exit 1
  fi
done

mkdir -p "$RUNTIME"/{config,run,logs,data/primary,data/replica,data/sentinel-1,data/sentinel-2,data/sentinel-3}
printf 'routesnord-e3-sentinel-runtime-v1\n' > "$RUNTIME/.routesnord-e3-owned"
cp "$CONFIG"/*.conf "$RUNTIME/config/"
: > "$RUNTIME/instances.tsv"

for name in primary replica sentinel-1 sentinel-2 sentinel-3; do
  sed -i \
    -e "s|^pidfile .*|pidfile $RUNTIME/run/$name.pid|" \
    -e "s|^logfile .*|logfile $RUNTIME/logs/$name.log|" \
    -e "s|^dir .*|dir $RUNTIME/data/$name|" \
    "$RUNTIME/config/$name.conf"
done

start_redis() {
  local name="$1"
  local config_file="$2"
  local port
  port="$(awk '$1 == "port" { print $2 }' "$RUNTIME/config/$config_file")"
  printf '%s\t%s\tSTARTING\n' "$name" "$port" >> "$RUNTIME/instances.tsv"
  if [[ "$name" == sentinel-* ]]; then
    redis-server "$RUNTIME/config/$config_file" --sentinel
  else
    redis-server "$RUNTIME/config/$config_file"
  fi
  local run_id=""
  for _ in $(seq 1 50); do
    run_id="$(redis-cli -h 127.0.0.1 -p "$port" --raw INFO server 2>/dev/null | sed -n 's/^run_id://p' | tr -d '\r' || true)"
    [[ -n "$run_id" ]] && break
    sleep 0.1
  done
  if [[ -z "$run_id" ]]; then
    echo "Redis $name did not become ready on $port." >&2
    return 1
  fi
  local replacement="$RUNTIME/instances.tsv.tmp"
  awk -F '\t' -v name="$name" -v port="$port" -v run_id="$run_id" \
    'BEGIN { OFS = "\t" } $1 == name { print name, port, run_id; next } { print }' \
    "$RUNTIME/instances.tsv" > "$replacement"
  mv "$replacement" "$RUNTIME/instances.tsv"
}

cleanup_on_error() {
  "$ROOT/scripts/stop.sh" --clean || true
}
trap cleanup_on_error ERR

start_redis primary primary.conf
start_redis replica replica.conf
start_redis sentinel-1 sentinel-1.conf
start_redis sentinel-2 sentinel-2.conf
start_redis sentinel-3 sentinel-3.conf

for _ in $(seq 1 100); do
  replica_status="$(redis-cli -h 127.0.0.1 -p 16380 --raw INFO replication 2>/dev/null | sed -n 's/^master_link_status://p' | tr -d '\r' || true)"
  sentinel_count="$(redis-cli -h 127.0.0.1 -p 26379 --raw SENTINEL sentinels routesnord-demo 2>/dev/null | grep -c '^name$' || true)"
  if [[ "$replica_status" == "up" && "$sentinel_count" -ge 2 ]]; then
    break
  fi
  sleep 0.1
done

if [[ "${replica_status:-}" != "up" || "${sentinel_count:-0}" -lt 2 ]]; then
  echo "Replica synchronization or Sentinel quorum did not become ready." >&2
  exit 1
fi
trap - ERR
echo "Isolated Redis Sentinel demo ready."
echo "Primary: 127.0.0.1:16379; replica: 127.0.0.1:16380"
echo "Sentinels: 127.0.0.1:26379, 26380, 26381; quorum: 2"
echo "Runtime: $RUNTIME"
