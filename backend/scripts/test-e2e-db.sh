#!/usr/bin/env bash
# Runs the e2e suite against an isolated database and Redis namespace.
# Usage: scripts/test-e2e-db.sh <suffix> [redis-db-index] [jest args...]
set -euo pipefail
SUFFIX="${1:?suffix required}"
REDIS_DB="${2:-1}"
shift 2 || shift $#
DB_NAME="whatsapp_communication_engine_test_${SUFFIX}"
DB_USER="${PGUSER:-$(whoami)}"
URL="postgresql://${DB_USER}@localhost:5432/${DB_NAME}?schema=public"
createdb "${DB_NAME}" 2>/dev/null || true
# Raw SQL time comparisons assume UTC sessions, matching managed Postgres defaults.
psql -d postgres -qc "ALTER DATABASE \"${DB_NAME}\" SET timezone TO 'UTC'" >/dev/null
DATABASE_URL="$URL" DIRECT_URL="$URL" pnpm exec prisma migrate deploy >/dev/null
DATABASE_URL="$URL" DIRECT_URL="$URL" REDIS_URL="redis://localhost:6379/${REDIS_DB}" REDIS_KEY_PREFIX="wcetest_${SUFFIX}" \
  STORAGE_LOCAL_PATH="./storage-test-${SUFFIX}" pnpm exec jest --config test/jest-e2e.json --runInBand "$@"
