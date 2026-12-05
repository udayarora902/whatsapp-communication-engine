# Architecture

WhatsApp Communication Engine is a multi-tenant WhatsApp customer engagement platform. The backend is a NestJS modular monolith with a separate worker process. Both processes share one codebase, one PostgreSQL database and one Redis instance.

## Processes

```
                 +-------------------+          +-------------------+
  Clients  --->  |  API process      |          |  Worker process   |
  (web, API,     |  src/main.ts      |          |  src/worker.main  |
   webhooks)     |  controllers      |          |  BullMQ processors|
                 |  guards, sockets  |          |  cron jobs        |
                 +---------+---------+          +---------+---------+
                           |                              |
                 +---------v---------+          +---------v---------+
                 |   PostgreSQL      |<-------->|      Redis        |
                 |   (Prisma)        |          | queues, cache,    |
                 +-------------------+          | locks, rate limits|
                                                +-------------------+
```

- The API process handles HTTP and Socket.IO. It never performs slow work inline. It persists state, emits domain events and enqueues jobs.
- The worker process runs BullMQ processors and cron jobs. It imports the same domain modules so business logic is shared, plus `*-worker.module.ts` files that register processors.
- Both can scale horizontally. Processors are idempotent and crons take distributed locks.

## Layers

1. `src/config` typed configuration loaded once and validated at boot.
2. `src/infra` technical services with no business meaning: Prisma, Redis, locks, cache, BullMQ, encryption, hashing, object storage, HTTP client with SSRF guard and circuit breaker, logging.
3. `src/common` cross-cutting application code: auth guards, permission guard, decorators, error types, exception filter, domain events, pagination, utilities.
4. `src/modules/<domain>` business domains. Each exposes a Nest module, controllers, services and DTOs, and declares which services other domains may use in a `*.contracts.ts` file.

## Tenancy model

Every business row has an `organizationId`. The `AuthGuard` resolves the tenant from the `x-organization-id` header (or route parameter) and verifies the authenticated user is an active member. The resolved principal carries the member's role permissions. API keys are bound to one organization and carry scopes. No query runs without an organization filter. PostgreSQL Row Level Security can be enabled as a second layer with RLS_ENABLED (see ADR 0006).

## Request flow

```
HTTP request
  -> ThrottlerGuard (IP rate limit)
  -> AuthGuard (JWT or API key, tenant resolution)
  -> PermissionsGuard (@RequirePermissions)
  -> ValidationPipe (DTO whitelist)
  -> IdempotencyInterceptor (@Idempotent)
  -> Controller -> Service -> Prisma
  -> DomainEventPublisher (in-process events) -> listeners enqueue jobs
  -> HttpExceptionFilter normalises errors to { error: { code, message, details, requestId } }
```

## Messaging pipeline

```
POST /v1/messages ----> MessagingService.enqueue ----> messages row (QUEUED) ----> queue message-send
                                                                                      |
Meta webhook ---> verify signature ---> queue webhook-inbound ---> processor         v
                                              |                              MessageSendProcessor
                                              v                              throttle per channel
                                   parse, find channel, contact,             provider.sendMessage
                                   conversation, persist INBOUND,            update status, events
                                   emit message.received                     emit message.sent
```

Providers implement one interface (`channels/providers/provider.interface.ts`). The Meta Cloud API adapter is the production path. A mock adapter drives tests. Unofficial WhatsApp Web adapters are isolated behind the same interface and disabled by default (ADR 0004).

## Campaign execution

Orchestration resolves the audience in batches, snapshots recipients, pre-renders variables and enqueues one job per batch with delays that honour the configured throughput. Batch processors re-check campaign state (pause, cancel) before every send and hand individual messages to the messaging pipeline with deterministic idempotency keys. Delivery statistics flow back through message status events.

## Automation engine

Workflow definitions are versioned JSON graphs. An execution persists its position and context in PostgreSQL. Every step is a separate BullMQ job whose id encodes the execution and step sequence, so restarts, duplicates and long waits are safe. Waits schedule the next step as a delayed job and a reconciliation cron recovers lost jobs.

## AI agents

Agents are configuration: instructions, model, tools, knowledge sources and escalation rules. The runner builds a transcript from the conversation, retrieves knowledge chunks (embeddings stored in PostgreSQL arrays now, pgvector later), runs a bounded tool loop through a provider abstraction (Anthropic, OpenAI, Gemini, mock), sends the reply through the messaging pipeline, and records tokens and cost per run. Tools are allowlisted, schema validated and permission checked.

## Integrations and developer platform

Connectors normalise external events (orders, payments, carts) into domain events that drive automations and analytics. Outbound webhooks fan domain events out to tenant endpoints with signed payloads and a persisted retry schedule.

## Billing

Subscriptions and plans live in PostgreSQL. Usage is an append-only ledger with idempotency keys; Redis mirrors running totals for fast limit checks. Platform billing is independent of Meta's conversation charges.

## Data stores

- PostgreSQL 14 or newer. Local Homebrew Postgres for development today; Supabase later by changing `DATABASE_URL` and `DIRECT_URL`.
- Redis 7 or newer for queues, cache, locks and rate limits.
- Object storage through `StorageService`: local disk driver now, S3 compatible driver next.

## Deployment shape

Development: local Postgres and Redis, `pnpm start:dev` and `pnpm start:worker:dev`.
Production: two container images from one Dockerfile (API and worker), managed Postgres and Redis, TLS at the load balancer. Kubernetes only when replica counts and environments justify it (ADR 0007).
