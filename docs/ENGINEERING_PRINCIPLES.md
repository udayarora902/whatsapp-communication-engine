# Engineering Principles

The source list contained 111 topics. This document filters it into what WhatsApp Communication Engine applies now, what is deferred until scale or operations justify it, and what does not apply to this product. Each adopted item names where it lives in the codebase so the principle is verifiable rather than aspirational.

Legend: **Now** means implemented or enforced in the current codebase. **Later** means planned, with the trigger that activates it. **No** means intentionally not applicable.

## Traffic and resilience

| Topic | Decision | Where or why |
| --- | --- | --- |
| Rate limiting | Now | `ThrottlerGuard` globally (300 req/min per IP, stricter on auth), per API key sliding window in `ApiKeyAuthService`, per channel send throttling in the message send processor |
| Caching | Now | `CacheService` on Redis for memberships, segment counts and analytics; short TTLs, explicit invalidation on writes |
| Cache invalidation | Now | Every cached value has an owner that calls `forget` or `forgetPrefix` on mutation (see `PrincipalService.invalidateMembership`) |
| Timeouts | Now | Every outbound call through `HttpClientService` has header and body timeouts; BullMQ jobs have attempt limits; Prisma transactions have `maxWait` and `timeout` |
| Retries | Now | `HttpClientService` retries idempotent calls on 408, 425, 429, 5xx; BullMQ retries failed jobs |
| Exponential backoff | Now | `defaultJobOptions` (exponential, 2s base) and the HTTP client backoff with jitter and Retry-After support |
| Idempotency | Now | `Idempotent()` decorator with persisted responses, deterministic job ids, unique constraints on provider message ids, usage ledger idempotency keys |
| Circuit breakers | Now | `CircuitBreaker` class in `src/infra/http` wraps provider adapters |
| Dead letter queues | Now | Failed BullMQ jobs are retained for seven days and processors distinguish retryable from terminal errors with `UnrecoverableError` |
| Backpressure | Now | Queue based processing; campaign batches are delayed to honour throughput; worker concurrency is configurable |
| Message queues | Now | BullMQ on Redis, one queue per workload in `queue-names.ts` |
| Pub/Sub | Now | In-process domain events through EventEmitter2; realtime inbox updates bridge processes and replicas through Redis pub/sub (ADR 0012) |
| Event-driven architecture | Now | Domains communicate through events and queues; listeners are thin and enqueue work |
| Cron jobs | Now | `@nestjs/schedule` in the worker process guarded by `DistributedLockService` |
| Load balancing | Later | Stateless API, so any L7 balancer works. Trigger: more than one API replica |
| Reverse proxies | Later | Terminate TLS at the proxy or cloud load balancer. Trigger: first deployment |
| API gateways | No | NestJS guards and interceptors cover auth, rate limiting and logging. A gateway adds cost without a second service to front |
| Service discovery | No | Modular monolith plus workers; addresses come from configuration |
| Saga pattern | Later | Current flows are single database transactions plus idempotent jobs. Trigger: a multi-service write path |
| Distributed transactions | No | Avoided by design. One PostgreSQL database and compensating idempotent jobs |
| Long polling | No | Socket.IO covers realtime |
| Server-Sent Events | No | Socket.IO covers realtime; SSE may return for streaming AI responses |
| Web Sockets | Now | Socket.IO gateway for the inbox |
| gRPC | No | REST plus webhooks is the public contract |
| HTTP/2 and HTTP/3 | Later | Handled by the edge proxy |

## Data

| Topic | Decision | Where or why |
| --- | --- | --- |
| Database indexing | Now | Composite indexes on every tenant scoped query path in the Prisma schema (`@@index([organizationId, ...])`) |
| Query optimization | Now | Pagination everywhere, selective `select`, batch loads instead of per-row queries |
| N+1 queries | Now | Conventions forbid per-item queries in loops; list endpoints load relations with a second keyed query |
| Connection pooling | Now | Prisma pool. Supabase pooler URL goes in `DATABASE_URL` with `DIRECT_URL` for migrations |
| Database migrations | Now | Prisma Migrate, committed migrations, `migrate deploy` in CI/CD |
| Schema versioning | Now | Migrations are the schema history; workflow definitions are versioned rows |
| Optimistic locking | Now | `version` column on conversations; updates are conditional |
| Pessimistic locking | Now | Atomic claims (conditional updates) for refresh token rotation and integration event processing |
| Distributed locks | Now | `DistributedLockService` (Redis SET NX PX with token based release) |
| Race conditions | Now | Unique constraints, idempotency keys, conditional updates, locks on crons |
| Deadlocks | Now | Transactions touch tables in a consistent order and stay short |
| Eventual consistency | Now | Campaign stats, usage counters and analytics caches are eventually consistent by design and documented as such |
| Encryption at rest | Now | Provider credentials, integration credentials and webhook secrets use AES-256-GCM via `EncryptionService`; disk encryption is the database host's responsibility |
| Backups | Later | Managed PostgreSQL automated backups (Supabase or RDS). Trigger: production. Retention of operational data is already automated |
| Read replicas | Later | Trigger: analytics load affecting API latency |
| Partitioning | Later | `messages`, `message_events` and `audit_logs` are the candidates. Trigger: tables above roughly 100M rows |
| Sharding | No | Tenant scoped single database is sufficient for the foreseeable scale |
| Replication | Later | Provided by the managed database |
| CAP theorem | Now | Documented choice: consistency for business writes (single PostgreSQL), availability for reads through caches |

## Delivery and operations

| Topic | Decision | Where or why |
| --- | --- | --- |
| CI/CD | Now | GitHub Actions: lint, typecheck, unit, e2e against service containers, line limit check |
| Docker | Now | Multi-stage `Dockerfile` for API and worker; `docker-compose.yml` for local infrastructure |
| Kubernetes | Later | Manifests are ready in `backend/deploy/k8s` (probes, HPA, PDB). Adopt when replica counts justify it |
| Helm charts | Later | Together with Kubernetes |
| Infrastructure as code | Later | Terraform for the cloud footprint. Trigger: first production environment |
| Terraform | Later | See above |
| Health checks | Now | `/health/live` and `/health/ready` (database and Redis) |
| Liveness and readiness probes | Now | Same endpoints; used by compose health checks and later by Kubernetes |
| Rolling deployments | Later | Default strategy once orchestrated |
| Blue-green deployment | No | Rolling plus feature flags is enough for this product |
| Canary releases | Later | Trigger: enough traffic to make a canary statistically meaningful |
| Rollbacks | Now | Immutable images, backwards compatible migrations (expand then contract) |
| Feature flags | Now | Organization settings JSON acts as a per tenant flag store; environment toggles for providers |
| Build caching | Now | pnpm store and Docker layer caching in CI |
| Dependency hell | Now | Pinned major versions, lockfile committed, build scripts allowlisted in `pnpm-workspace.yaml` |
| Semantic versioning | Now | Package version and API path version (`/v1`) |
| API versioning | Now | URI versioning; breaking changes mean a new path version |
| Cold starts | No | Long running Node processes, not serverless |
| Serverless limits | No | Not serverless |
| Autoscaling | Later | Worker replicas scale on queue depth. Trigger: production load |
| Horizontal scaling | Now | API and workers are stateless; queue consumers are safe to run in parallel |
| Vertical scaling | Later | First lever for PostgreSQL |
| CDN and edge caching | No | Backend only; media is served through signed URLs from object storage |
| Multi-region deployment | No | Single region (ap-south-1) for the initial market |
| Disaster recovery | Later | Managed backups plus a tested restore runbook. Trigger: production |
| Failover | Later | Managed database failover |
| Chaos engineering | No | Not justified at this stage |
| Cost optimization | Now | Local development without Docker, free tier friendly, AI cost tracking per run |

## Observability

| Topic | Decision | Where or why |
| --- | --- | --- |
| Logging | Now | pino structured JSON with request ids and redaction of secrets |
| Monitoring and metrics | Now | `/metrics` (Prometheus) on the API and worker: HTTP latency, outbound calls, circuit breaker state, queue depth, process metrics |
| Distributed tracing | Now | OpenTelemetry (`OTEL_ENABLED`), HTTP, Express, Redis and Prisma instrumentation, trace ids in logs |
| Alerts | Later | On error budget burn, queue depth and webhook failure rates |
| SLOs, SLIs, error budgets | Now | Targets documented in the PRD (99.9 percent availability, P95 under 300 ms); measured once metrics exist |
| Observability | Now | Request ids, audit logs, job ids and execution step logs make incidents traceable today |
| Latency, throughput, P99, tail latency | Now | k6 scenarios with SLO thresholds in `backend/load-tests`; baseline P95 under 15 ms at 250 requests per second on one machine |
| Production incidents, on-call, postmortems | Later | Runbook skeleton in `docs/RUNBOOK.md`; process starts with the first customers |

## Security

| Topic | Decision | Where or why |
| --- | --- | --- |
| IAM | Now | RBAC with permission catalog, system roles, custom roles, platform admin flag |
| OAuth | Now | Google sign-in (ID token verification), Shopify OAuth connector |
| JWT rotation | Now | Short lived access tokens, refresh token rotation with reuse detection and family revocation |
| Secrets management | Now | Environment variables only, no secrets in source; encrypted credentials at rest. Later: a secrets manager in production |
| TLS and encryption in transit | Now | HTTPS enforced for all outbound calls; inbound TLS terminates at the proxy |
| CORS | Now | Explicit origin allowlist and header allowlist in `main.ts` |
| CSRF | Now | Bearer tokens in headers, no cookie sessions, so CSRF does not apply; documented |
| SQL injection | Now | Prisma parameterization; raw SQL only through `Prisma.sql` |
| XSS | Now | API returns JSON only; Helmet headers; template rendering is for WhatsApp text, not HTML |
| SSRF | Now | `assertPublicUrl` blocks private and link-local targets for tenant supplied URLs |
| WAF and DDoS protection | Later | Cloud provider edge. Trigger: production |
| Webhooks | Now | Inbound signature verification for Meta and every connector; outbound HMAC signatures with timestamps |
| Clock skew | Now | Signature tolerance windows (5 minutes); databases run in UTC so raw SQL time comparisons are correct |
| DNS | Now | SSRF guard resolves hosts before connecting; otherwise platform concern |
| TCP vs UDP | No | Not a design decision for this product |

## Code health

| Topic | Decision | Where or why |
| --- | --- | --- |
| Memory leaks | Now | Bounded caches (template compile cache), streaming exports, bounded response capture in webhooks |
| Garbage collection | No | Default Node settings; revisit with profiling data |
| Thread safety | Now | Node single threaded; shared state lives in Redis or PostgreSQL |
| Network partitions | Now | Workers tolerate Redis or PostgreSQL blips through retries; locks expire by TTL |
