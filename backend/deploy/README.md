# Deployment assets

Kubernetes is optional. ADR 0007 (`docs/decisions/ADR-0007-no-kubernetes-yet.md`) keeps the
default deployment as two containers (API and worker) built from one image, running on any
container host with managed PostgreSQL and Redis. The manifests here are a ready starting point
for when replica counts or environments justify an orchestrator. Nothing in the application
depends on them.

## Layout

```
deploy/
  k8s/                     Kustomize base: API and worker Deployments, Service, worker HPA,
                           PodDisruptionBudgets, ConfigMap, Secret template, migrate Job.
  observability/           OpenTelemetry collector and Prometheus configs used by the
                           `observability` docker compose profile.
```

## Images

One Dockerfile, two targets:

| Target | Purpose | Command |
| --- | --- | --- |
| `runtime` (default) | API (`node dist/main.js`) or worker (`node dist/worker.main.js`) | `docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t whatsapp-communication-engine-backend .` |
| `migrate` | Runs `prisma migrate deploy` once and exits | `docker build --target migrate -t whatsapp-communication-engine-migrate .` |

The runtime image never migrates on start. Run the migrate image (compose `migrate` service,
the Kubernetes `whatsapp-communication-engine-migrate` Job, or a CI step) before rolling out a new version.
Migrations are expand then contract, so the previous release keeps working during the rollout.

Both images run as the non root user `10001`. The runtime image has a `HEALTHCHECK` that calls
`/health/live` on `HEALTHCHECK_PORT` (3000 for the API, 9464 for the worker metrics server).
`GIT_SHA` is baked in and reported by `GET /health/info`.

## Kubernetes

```
kubectl create namespace whatsapp-communication-engine
kubectl -n whatsapp-communication-engine create secret generic whatsapp-communication-engine-secrets --from-env-file=.env.production
kubectl apply -k deploy/k8s            # edit images and the ConfigMap first
```

Probes: liveness on `/health/live`, readiness on `/health/ready` (database, Redis, queue
connectivity, and a `shutdown` indicator that turns down while the API drains). Readiness
reports `queues.state: degraded` without failing when a queue holds more failed jobs than
`READINESS_FAILED_JOB_THRESHOLD`, so a backlog does not pull healthy pods out of rotation.

Graceful shutdown: the API stops accepting connections on SIGTERM and waits up to 25 seconds
for in flight requests (`terminationGracePeriodSeconds: 40`). The worker closes BullMQ workers
first so active jobs finish, with a 30 second ceiling (`terminationGracePeriodSeconds: 45`).

Resources are sized small (100m CPU, 256Mi memory requests). The worker HPA scales on CPU; queue
depth from `whatsapp_communication_engine_queue_jobs` is the better signal once KEDA or prometheus-adapter exists.

## Local observability stack

```
docker compose --profile observability up
```

Adds an OpenTelemetry collector on `:4318` (prints spans with the debug exporter) and Prometheus
on `:9090` scraping `api:3000/metrics` and `worker:9464/metrics`. Set `OTEL_ENABLED=true` in
`.env` to send traces. When `METRICS_TOKEN` is set, add the token to `prometheus.yml`.

## Environment reference (platform layer)

| Variable | Default | Meaning |
| --- | --- | --- |
| `METRICS_ENABLED` | `true` | Serve `/metrics` on the API and the worker metrics server |
| `METRICS_TOKEN` | unset | When set, scrapes need `Authorization: Bearer <token>` |
| `WORKER_METRICS_PORT` | `9464` | Worker metrics and liveness port |
| `REQUEST_TIMEOUT_MS` | `30000` | Global API request timeout (504 `REQUEST_TIMEOUT`) |
| `READINESS_FAILED_JOB_THRESHOLD` | `1000` | Failed jobs per queue before readiness reports degraded |
| `OTEL_ENABLED` | `false` | Start the OpenTelemetry SDK |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318` | OTLP HTTP base url (`/v1/traces` is appended) |
| `OTEL_SERVICE_NAME` | `whatsapp-communication-engine-backend` | Service name; the worker adds `-worker` |
| `STORAGE_DRIVER` | `local` | `s3` selects the S3 driver |
| `S3_BUCKET`, `S3_REGION` | unset | Required for `s3` |
| `S3_ENDPOINT` | unset | Custom endpoint for MinIO or R2 (enables path style) |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | unset | Static credentials; omit to use the AWS default chain (IRSA, instance role) |
| `GIT_SHA` | unset | Commit reported by `/health/info` |
| `RETENTION_*_DAYS` | see configuration.ts | Platform retention defaults used by the 03:00 UTC cron |
