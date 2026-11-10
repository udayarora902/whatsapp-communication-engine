#!/usr/bin/env bash
# Applies scripts/pgvector/enable.sql to the database in DATABASE_URL.
# Usage: DATABASE_URL=postgresql://... EMBEDDING_DIMENSIONS=1536 scripts/pgvector/enable.sh
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL must be set}"
DIMS="${EMBEDDING_DIMENSIONS:-1536}"
if ! [[ "$DIMS" =~ ^[0-9]+$ ]] || (( DIMS < 1 || DIMS > 16000 )); then
  echo "EMBEDDING_DIMENSIONS must be an integer between 1 and 16000" >&2
  exit 1
fi
# psql does not understand Prisma's ?schema= query parameter, so it is stripped.
URL="$(printf '%s' "$DATABASE_URL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')"
AVAILABLE="$(psql "$URL" -Atc "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'")"
if [[ "$AVAILABLE" != "1" ]]; then
  echo "pgvector is not available on this server. Install it (or use a host that ships it) first." >&2
  exit 1
fi
psql "$URL" -v ON_ERROR_STOP=1 -v dims="$DIMS" -f "$(dirname "$0")/enable.sql"
echo "pgvector storage enabled with ${DIMS} dimensions. Set VECTOR_STORE=pgvector and restart."
