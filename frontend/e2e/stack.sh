#!/usr/bin/env bash
# Starts an isolated backend (API and worker) for browser tests, builds the frontend against it,
# runs Playwright, and stops everything on exit.
# Usage: E2E_RUN=<suffix> e2e/stack.sh [playwright args]
# Each suffix gets its own database, Redis namespace, ports and build folder, so runs can overlap.
set -euo pipefail
cd "$(dirname "$0")/.."
FRONTEND_DIR=$(pwd)
BACKEND_DIR="$FRONTEND_DIR/../backend"
RUN=${E2E_RUN:-web}
API_PORT=${E2E_API_PORT:-3200}
WEB_PORT=${E2E_WEB_PORT:-3201}
METRICS_PORT=${E2E_METRICS_PORT:-9480}
REDIS_DB=${E2E_REDIS_DB:-9}
DB="whatsapp_communication_engine_e2e_${RUN}"
export NEXT_DIST_DIR=".next-e2e-${RUN}"
export NEXT_TSCONFIG="tsconfig.e2e-${RUN}.json"
printf '{ "extends": "./tsconfig.json" }\n' > "$NEXT_TSCONFIG"
DB_USER=${PGUSER:-$(whoami)}
URL="postgresql://${DB_USER}@localhost:5432/${DB}?schema=public"
LOGS=$(mktemp -d)

dropdb --if-exists "$DB" >/dev/null
createdb "$DB"
psql -d postgres -qc "ALTER DATABASE \"$DB\" SET timezone TO 'UTC'" >/dev/null
(cd "$BACKEND_DIR" && DATABASE_URL="$URL" DIRECT_URL="$URL" node_modules/.bin/prisma migrate deploy >/dev/null)
[ -f "$BACKEND_DIR/dist/main.js" ] || (cd "$BACKEND_DIR" && pnpm build >/dev/null)

export NODE_ENV=test DATABASE_URL="$URL" DIRECT_URL="$URL" REDIS_URL="redis://localhost:6379/${REDIS_DB}" REDIS_KEY_PREFIX="wcee2e${RUN}" \
  THROTTLE_LIMIT_PER_MINUTE=100000 EXPOSE_DEV_TOKENS=true LOG_LEVEL=warn CORS_ORIGINS="http://localhost:${WEB_PORT}" \
  FRONTEND_URL="http://localhost:${WEB_PORT}" AI_DEFAULT_PROVIDER=mock EMBEDDINGS_PROVIDER=mock \
  STORAGE_LOCAL_PATH="$LOGS/storage" APP_URL="http://localhost:${API_PORT}" MOCK_AUTO_STATUS=false
(cd "$BACKEND_DIR" && PORT=$API_PORT exec node dist/main.js >"$LOGS/api.log" 2>&1) &
API_PID=$!
(cd "$BACKEND_DIR" && WORKER_METRICS_PORT=$METRICS_PORT exec node dist/worker.main.js >"$LOGS/worker.log" 2>&1) &
WORKER_PID=$!
cleanup() {
  kill "$API_PID" "$WORKER_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -f "$FRONTEND_DIR/$NEXT_TSCONFIG"
  dropdb --if-exists "$DB" >/dev/null 2>&1 || true
  redis-cli -n "$REDIS_DB" --scan --pattern "wcee2e${RUN}:*" | xargs -r redis-cli -n "$REDIS_DB" del >/dev/null 2>&1 || true
  echo "Backend logs: $LOGS"
}
trap cleanup EXIT
for _ in $(seq 1 60); do curl -sf "http://localhost:${API_PORT}/health/ready" >/dev/null && break; sleep 0.5; done

unset NODE_ENV
NEXT_PUBLIC_API_URL="http://localhost:${API_PORT}" API_INTERNAL_URL="http://localhost:${API_PORT}" pnpm build >"$LOGS/web-build.log" 2>&1
export E2E_API_URL="http://localhost:${API_PORT}" E2E_WEB_PORT=$WEB_PORT
API_INTERNAL_URL="http://localhost:${API_PORT}" pnpm exec playwright test "$@"
