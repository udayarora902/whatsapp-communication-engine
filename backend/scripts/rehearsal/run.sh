#!/usr/bin/env bash
# Runs the business day rehearsal against a real API and worker process.
# Usage: scripts/rehearsal/run.sh [--build] [--fresh] [--keep-db] [--serve]
#   --build    rebuild dist even when it exists
#   --fresh    drop and recreate the rehearsal database first
#   --serve    start the processes and wait without running the scenario (for debugging)
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$BACKEND_DIR"

DB_NAME="${REHEARSAL_DB:-whatsapp_communication_engine_rehearsal}"
API_PORT="${REHEARSAL_API_PORT:-3095}"
WEBHOOK_PORT="${REHEARSAL_WEBHOOK_PORT:-3096}"
LOG_DIR="${REHEARSAL_LOG_DIR:-$BACKEND_DIR/scripts/rehearsal/.logs}"
BUILD=0
FRESH=0
SERVE=0
for arg in "$@"; do
  case "$arg" in
    --build) BUILD=1 ;;
    --fresh) FRESH=1 ;;
    --serve) SERVE=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

DB_URL="postgresql://${PGUSER:-$(whoami)}@${PGHOST:-localhost}:${PGPORT:-5432}/${DB_NAME}?schema=public"

# Outbound webhooks may only reach a loopback receiver when NODE_ENV is test (see
# src/modules/developer-api/webhook-target.policy.ts), so both processes run in test mode.
# Test mode also loads .env.test before .env, which is why every value that matters is set here.
export NODE_ENV=test
export PORT="$API_PORT"
export APP_URL="http://localhost:${API_PORT}"
export DATABASE_URL="$DB_URL"
export DIRECT_URL="$DB_URL"
export REDIS_URL="${REHEARSAL_REDIS_URL:-redis://localhost:6379/0}"
export REDIS_KEY_PREFIX=wcerehearsal
export LOG_LEVEL=warn
export THROTTLE_LIMIT_PER_MINUTE=100000
export EXPOSE_DEV_TOKENS=true
export AI_DEFAULT_PROVIDER=mock
export EMBEDDINGS_PROVIDER=mock
export VECTOR_STORE=pgarray
export WEBHOOK_ALLOW_PRIVATE_TARGETS=true
# The scenario posts every delivery status itself and asserts exact counts.
export MOCK_AUTO_STATUS=false
export WORKER_METRICS_PORT=9475
export STORAGE_DRIVER=local
export STORAGE_LOCAL_PATH="${BACKEND_DIR}/scripts/rehearsal/.storage"
export SHORT_LINK_BASE_URL="http://localhost:${API_PORT}/l"
export WIDGET_SCRIPT_URL="http://localhost:${API_PORT}/widget/v1.js"
export SMTP_URL=
export OTEL_ENABLED=false

mkdir -p "$LOG_DIR"

if [ "$FRESH" = 1 ]; then
  dropdb --if-exists "$DB_NAME"
fi
if ! psql -lqt | cut -d '|' -f 1 | tr -d ' ' | grep -qx "$DB_NAME"; then
  echo "creating database $DB_NAME"
  createdb "$DB_NAME"
fi
# Timestamps are compared in UTC everywhere; a session timezone would skew raw SQL analytics.
psql -q -d "$DB_NAME" -c "ALTER DATABASE \"$DB_NAME\" SET timezone TO 'UTC'" >/dev/null
pnpm exec prisma migrate deploy >"$LOG_DIR/migrate.log" 2>&1 || { cat "$LOG_DIR/migrate.log"; exit 1; }

# Queue state from an earlier run must not leak into this one.
redis-cli -u "$REDIS_URL" --scan --pattern 'wcerehearsal:*' | xargs -n 500 redis-cli -u "$REDIS_URL" del >/dev/null 2>&1 || true

if [ "$BUILD" = 1 ] || [ ! -f dist/main.js ] || [ ! -f dist/worker.main.js ]; then
  echo "building"
  pnpm build >"$LOG_DIR/build.log" 2>&1 || { cat "$LOG_DIR/build.log"; exit 1; }
fi

API_PID=""
WORKER_PID=""
cleanup() {
  for pid in $API_PID $WORKER_PID; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  for pid in $API_PID $WORKER_PID; do
    for _ in $(seq 1 30); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.5
    done
    kill -KILL "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

node dist/main.js >"$LOG_DIR/api.log" 2>&1 &
API_PID=$!
node dist/worker.main.js >"$LOG_DIR/worker.log" 2>&1 &
WORKER_PID=$!

echo "waiting for the API on port $API_PORT"
ready=0
for _ in $(seq 1 120); do
  if curl -sf "http://localhost:${API_PORT}/health/ready" >/dev/null; then
    ready=1
    break
  fi
  if ! kill -0 "$API_PID" 2>/dev/null || ! kill -0 "$WORKER_PID" 2>/dev/null; then
    break
  fi
  sleep 0.5
done
if [ "$ready" != 1 ]; then
  echo "API or worker did not become ready; see $LOG_DIR" >&2
  tail -n 40 "$LOG_DIR/api.log" "$LOG_DIR/worker.log" >&2
  exit 1
fi

if [ "$SERVE" = 1 ]; then
  echo "serving on http://localhost:${API_PORT}; press Ctrl+C to stop"
  wait "$API_PID"
  exit 0
fi

set +e
REHEARSAL_BASE_URL="http://localhost:${API_PORT}" \
REHEARSAL_WEBHOOK_PORT="$WEBHOOK_PORT" \
REHEARSAL_DATABASE_URL="$DB_URL" \
  node scripts/rehearsal/main.mjs
status=$?
set -e
exit "$status"
