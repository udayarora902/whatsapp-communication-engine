# Runbook

Operational procedures for the WhatsApp Communication Engine backend. Commands run from `backend/` unless noted.

## Local development

```
cp .env.example .env            # fill DATABASE_URL, REDIS_URL, JWT secrets, ENCRYPTION_KEY
pnpm install
pnpm prisma:migrate             # applies migrations and generates the client
pnpm prisma:seed                # plans catalog
pnpm start:dev                  # API on http://localhost:3000, Swagger on /docs
pnpm start:worker:dev           # BullMQ processors and cron jobs
```

Local infrastructure without Docker: Homebrew PostgreSQL 14 and Redis. With Docker: `docker compose up postgres redis`.

## Tests

```
pnpm test                       # unit tests
pnpm test:e2e                   # end-to-end against whatsapp_communication_engine_test (.env.test)
scripts/test-e2e-db.sh <suffix> <redis-db> [specs]   # isolated database per suite
pnpm check:lines                # 300 line limit
pnpm typecheck && pnpm lint
```

## Database

- Create a migration: edit `prisma/schema/<domain>.prisma`, run `pnpm prisma:migrate --name <change>`, review the SQL in `prisma/schema/migrations`.
- Deploy migrations: `pnpm prisma:deploy` (run before starting new API or worker versions; migrations are expand then contract so old code keeps working).
- Switching to Supabase: set `DATABASE_URL` to the pooler URL (port 6543, `pgbouncer=true`) and `DIRECT_URL` to the direct connection (port 5432). Enable the `vector` extension and set `VECTOR_STORE=pgvector` after adding the vector column migration.

## Queues

- Inspect a queue: `redis-cli --scan --pattern 'wce:bull:<queue>:*' | head`.
- Failed jobs are retained seven days. Retry from code with `Queue.retryJobs()` or by re-enqueuing with the same deterministic job id after the failed job is removed.
- Draining before a deploy: stop workers with SIGTERM; BullMQ finishes active jobs and the process exits.

## Incidents

| Symptom | Check | Action |
| --- | --- | --- |
| `/health/ready` reports database down | PostgreSQL connectivity, connection count | Restart API after the database recovers; Prisma reconnects automatically |
| Messages stuck in QUEUED | worker running, `message-send` queue depth, channel status | Start workers; check provider credentials and channel health endpoint |
| Webhook deliveries failing | `webhook_deliveries` with status FAILED or EXHAUSTED | Verify the customer endpoint, replay via the API |
| Campaign stuck in RUNNING | `campaign_recipients` PENDING count, `campaign-batch` queue | Reconciliation cron re-enqueues batches; or pause and resume |
| Workflow execution stuck WAITING | `resumeAt` in the past | Reconciliation cron every 5 minutes re-enqueues; check the worker log |
| Refresh token reuse alerts | `refresh_sessions` revoked families | Expected on token theft; user must log in again |

## Observability

- Metrics: `GET /metrics` on the API and `:9464/metrics` on the worker (bearer `METRICS_TOKEN` when set). `docker compose --profile observability up` starts a local collector and Prometheus.
- Tracing: `OTEL_ENABLED=true` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318`.
- `GET /health/info` shows version and commit (`GIT_SHA`).

## Security operations

- Locked account: wait `LOCKOUT_MINUTES`, or a platform admin calls `POST /api/v1/admin/users/:id/unlock`.
- Suspend a tenant: `POST /api/v1/admin/organizations/:id/suspend`.
- Enable Row Level Security: connect as a non superuser role, then set `RLS_ENABLED=true`.

## Privacy requests

Export or erase a contact with `POST /api/v1/privacy/contacts/:id/export` or `/erase`, then poll `GET /api/v1/privacy/requests/:id`. Both are idempotent.

## pgvector

On a database that provides the extension (Supabase): `DATABASE_URL=... EMBEDDING_DIMENSIONS=1536 pnpm db:enable-pgvector`, then `VECTOR_STORE=pgvector` and restart. Details in `backend/scripts/pgvector/README.md`.

## OCR for scanned PDFs

Knowledge base PDFs without a text layer fail with `EXTRACTION_FAILED` and reason `empty`. To OCR them, install poppler and tesseract on every worker host and set `OCR_ENABLED=true`:

```
brew install tesseract poppler                 # macOS
apt install tesseract-ocr poppler-utils        # Debian and Ubuntu
```

Availability is checked once at startup and logged by `PdfOcr`; restart after installing. With OCR enabled but a binary missing, scanned PDFs fail with reason `ocr_unavailable`. OCR reads at most 20 pages at 200 dpi in English within 120 seconds, running one tesseract process at a time in a temporary directory that is always removed.

## Time zones

Every database must run in UTC (`ALTER DATABASE <name> SET timezone TO 'UTC'`). Supabase and RDS default to UTC; local Homebrew Postgres does not.

## Secrets rotation

- `ENCRYPTION_KEY`: add the new key as a new version in `EncryptionService` (code change), re-encrypt rows with a maintenance script, then retire the old version.
- JWT secrets: rotating invalidates all sessions; announce before rotating.
- Meta access tokens: use the channel rotate credentials endpoint.

## Backups and restore

Managed database backups (daily, 7 day retention minimum). Restore drill: restore to a scratch database, run `pnpm prisma:deploy` to confirm migration state, run the e2e suite against it.

## Staging on free tiers

See `backend/deploy/staging/README.md` and the root `render.yaml`. The API runs with `EMBED_WORKER=true` there because free plans have no background workers.

## Deployment checklist

1. CI green (lint, typecheck, unit, e2e, line limit).
2. `pnpm prisma:deploy` against the target database.
3. Run the migrate image target or `pnpm prisma:deploy`, then roll workers, then API.
4. Verify `/health/ready`, send a test message on a mock channel, check queue depth.
5. Watch error rate and webhook failure counts for 30 minutes.
