# Code Map

A guided tour of `backend/`. Each section says what the folder owns, the entry points worth reading first, and how it talks to the rest of the system. Domain sections are kept short; the code and Swagger (`/docs`) are the detailed reference.

## Top level

| Path | Purpose |
| --- | --- |
| `prisma/schema/*.prisma` | Data model, one file per domain: `base`, `identity`, `channels`, `contacts`, `messaging`, `campaigns`, `automation`, `ai`, `integrations`, `billing`, `platform` |
| `prisma/schema/migrations/` | Generated SQL migrations (never edited by hand after applying) |
| `prisma/seed.ts` | Plan catalog seed |
| `src/main.ts` | API process bootstrap: Helmet, CORS, validation pipe, exception filter, Swagger |
| `src/worker.main.ts` | Worker process bootstrap: application context only, graceful shutdown |
| `src/app.module.ts` | Wires infrastructure, global guards (throttle, auth, permissions) and all API domain modules |
| `src/worker.module.ts` | Wires infrastructure and all `*-worker.module.ts` modules |
| `src/modules/domain-modules.ts` | The single registry of domain modules for both processes |
| `scripts/check-file-lines.mjs` | Enforces the 300 line rule |
| `scripts/test-e2e-db.sh` | Runs an e2e suite against an isolated database and Redis namespace |
| `scripts/rehearsal/` | Business day rehearsal: drives the real API and worker over HTTP through the MOCK provider (see its README) |
| `test/utils/test-app.ts` | `TestApp` helper: boots the app, resets the database, registers tenants, creates mock channels |

## `src/config`

`configuration.ts` turns environment variables into a typed `AppConfig` (database, redis, auth, encryption, meta, storage, ai, worker). `env.validation.ts` fails fast at boot on missing secrets. Everything reads configuration through `ConfigService.get('section.key')`.

## `src/infra`

| Folder | Service | Notes |
| --- | --- | --- |
| `prisma/` | `PrismaService` | Extends `PrismaClient`; `runInTransaction` with sane timeouts; `isHealthy` |
| `redis/` | `RedisService`, `CacheService`, `DistributedLockService` | Namespaced keys (`wce:...`), JSON helpers, scan based pattern deletes, SET NX locks with token release |
| `queue/` | `QueueModule`, `queue-names.ts`, `job-options.ts` | Registers every BullMQ queue once; default retries with exponential backoff; `tenantJobId` helper |
| `crypto/` | `EncryptionService`, `HashingService` | AES-256-GCM with key versions; argon2id; SHA-256 and HMAC; timing safe compare |
| `storage/` | `StorageService`, `LocalStorageDriver`, `S3StorageDriver` | Tenant prefixed keys, signed URLs, path traversal guard; S3, MinIO or R2 with server side encryption via `STORAGE_DRIVER=s3` |
| `http/` | `HttpClientService`, `ssrf-guard.ts`, `circuit-breaker.ts` | Timeouts, retries with jitter, Retry-After, public target enforcement, breaker states |
| `logging/` | `LoggerModule` | pino with request ids, trace ids, redaction and organization id in logs |
| `observability/` | `MetricsService`, interceptors, `QueueInspector` | Prometheus registry, HTTP latency histogram, request timeout (`@SkipTimeout`), queue gauges, graceful shutdown helpers, routes served outside `/api` |
| `tenancy/` | `TenantContext`, `TenantContextInterceptor` | AsyncLocalStorage tenant scope used by the Row Level Security Prisma extension |

## `src/common`

| Folder | Contents |
| --- | --- |
| `decorators/` | `Public`, `RequirePermissions`, `AllowApiKey`, `SkipOrganizationScope`, `PlatformAdminOnly`, `CurrentPrincipal`, `CurrentOrganizationId`, `CurrentUserId`, `ClientInfo` |
| `guards/` | `AuthGuard` (JWT or API key, tenant resolution from header or route param), `PermissionsGuard` |
| `filters/` | `HttpExceptionFilter`: uniform `{ error: { code, message, details, requestId } }`, Prisma P2002 and P2025 mapping |
| `errors/` | `DomainError` and subclasses (`NotFound`, `Conflict`, `Forbidden`, `Validation`, `RateLimited`, `InvalidState`, `Provider`) |
| `events/` | `EVENTS` catalog, `DomainEventPublisher`, `PUBLIC_WEBHOOK_EVENTS` |
| `dto/` | `PaginationQueryDto`, `paginate()` |
| `types/` | `AuthPrincipal`, token payloads, Express request augmentation |
| `utils/` | `normalizePhone`, `renderTemplate` (Handlebars), `slugify`, `periodKey` |

## Identity and platform modules (`src/modules`)

| Module | Owns | Read first |
| --- | --- | --- |
| `auth/` | Register, login, Google sign-in, MFA (`mfa/`), lockout, sessions, refresh rotation, email flows, `TokenService`, `PrincipalService`, `ApiKeyAuthService` | `auth.service.ts`, `token.service.ts`, `mfa/` |
| `platform-admin/` | Operator endpoints under `/api/v1/admin`: organizations, suspension, user lock | `platform-admin.controller.ts` |
| `users/` | Profile read and update | `users.service.ts` |
| `organizations/` | Organizations, members, invitations, roles; seeds system roles on creation | `organizations.service.ts`, `members.service.ts`, `roles.service.ts` |
| `rbac/` | Permission catalog, system roles, `AuthorizationService` | `permissions.catalog.ts`, `system-roles.ts` |
| `api-keys/` | Scoped API keys shown once, hashed at rest | `api-keys.service.ts` |
| `audit/` | `AuditService.record` and `recordFor`, scrubbing, listing | `audit.service.ts` |
| `idempotency/` | `Idempotent(scope)` decorator and interceptor backed by `idempotency_keys` | `idempotency.interceptor.ts` |
| `health/` | `/health/live`, `/health/ready` (database, Redis, queues, draining), `/health/info` | `health.controller.ts` |
| `maintenance/` | Daily retention job and per-organization retention settings | `retention.service.ts` |
| `privacy/` | Contact data export and erasure requests on the `privacy` queue | `privacy-erasure.service.ts` |

## Business domain modules

Each domain has `<domain>.module.ts` for the API process and, where it has background work, `<domain>-worker.module.ts` for the worker process. Cross-domain calls go through exported services with stable signatures or through domain events.

### channels

WhatsApp provider abstraction. `providers/provider.interface.ts` defines connect, send, templates, webhook parsing and signature checks. `ProviderRegistry` resolves META_CLOUD (Graph API v21 through `HttpClientService`), MOCK (in memory, used by tests) and EVOLUTION (isolated skeleton, see its README). `ProviderError` classifies failures as retryable or terminal and maps Meta error codes. `ChannelsService` handles CRUD and status changes, `ChannelCredentialsService` owns all encrypted tokens, `ChannelHealthService` runs health checks, phone sync and quality updates. Credentials never leave the service layer.

### templates

`TemplatesService` creates drafts, submits to Meta (PENDING) or auto approves on MOCK, syncs from the provider and applies status webhooks (emits `template.status_changed`). `template-variables.ts` extracts placeholders and validates parameter counts before a send.

### messaging

The send and receive pipeline. `MessagingService.enqueue` validates channel, capability, contact, consent, suppression, the 24 hour service window and template approval, persists a QUEUED message and enqueues `message-send` with the message id as job id (idempotency keys replay the existing row). `MessageSendProcessor` applies a Redis token bucket per channel, sends through the provider and records usage. Meta webhooks are verified, acknowledged at once and processed by `WebhookInboundProcessor` into inbound messages (contact, conversation, media), monotonic status updates, template and quality updates. `ConversationsCoreService` finds or opens conversations and maintains timestamps and unread counters. Read first: `messaging.service.ts`, `outbound-send.handler.ts`, `inbound-message.handler.ts`.

### contacts

Tenant scoped customer records with E.164 phones unique per organization. `ContactsService` is the cross-domain port (`findOrCreateByPhone`, `getById`, `isSuppressed`, `buildTemplateContext` exposing `{{customer.*}}`). Also owns attribute definitions, tags, notes, consent records, suppression list, STOP and START keyword handling on inbound messages, bulk edits, transactional merges, an activity timeline, CSV import on the `contact-import` queue (hand written RFC 4180 parser) and streamed CSV export.

### segments

Rule trees (`and` and `or` groups, depth 3, 50 conditions) validated by a pure validator and compiled to a Prisma `ContactWhereInput`. `SegmentsService.resolveContactIds` is an async generator yielding id batches by cursor while excluding deleted, opted out and suppressed contacts; campaigns and automation consume it. Counts are cached.

### campaigns

Lifecycle API with approval rules; allowed transitions live in `campaign-state-machine.ts`. Start enqueues orchestration (`campaign:{id}:orchestrate`), which snapshots recipients, pre-renders variables and enqueues delayed batch jobs (`campaign:{id}:batch-{n}`) that honour the throughput setting. Batch processors re-check pause and cancel before every send and hand messages to messaging with key `campaign:{id}:{contactId}`. Listeners move recipients through delivery states, attribute replies within 72 hours and order revenue within 7 days. A worker cron promotes scheduled campaigns and re-enqueues stale batches.

### inbox

Shared team inbox. Conversation listing with one keyed query for last messages, detail with contact profile, replies through messaging with the service window enforced, assignment with optimistic concurrency on `version` and full history, human handover, labels, notes, teams, saved replies, inbox settings and metrics. Routing supports manual, round robin and least busy over online agents, driven by assignment rules in organization settings. SLA breaches are flagged by a locked cron. Support agents only see their own, unassigned or team conversations. `InboxGateway` (Socket.IO namespace `/inbox`) authenticates with the access token and pushes message, status, conversation and notification events.

### automation

Versioned JSON workflow graphs validated by a pure validator and evaluated by a pure condition engine (17 operators, no eval). Domain events are matched to active workflows, deduplicated and started as executions. Each step is one BullMQ job (`execution:{id}:step-{n}`) that runs only when its sequence is next, so retries are safe. Handlers exist for every node type (message, tags, contact update, assignment, HTTP with the SSRF guard, AI agent, notify, waits). Waits persist in PostgreSQL; a reconciliation cron recovers lost jobs and stalled runs. Scheduled triggers use a five field cron matcher; webhook triggers are HMAC verified.

### knowledge-base

Sources (text, markdown, FAQ, URL; PDF and DOCX pending extractor packages) are chunked (about 400 tokens with overlap), embedded in batches and stored as arrays by the `knowledge-index` processor. `RetrievalService` ranks by cosine similarity through the `VectorStore` interface (`PgArrayVectorStore` now, `PgVectorStore` reserved for Supabase).

### ai-agents

Agent configuration, a fixed tool catalog with schema validation, permission checks, timeouts and per-call logging, and a provider abstraction over Anthropic, OpenAI, Gemini and a deterministic mock. `AgentPipelineService` runs retrieval, prompt building and a bounded tool loop. The `ai` processor (`ai:{conversationId}:{messageId}`) answers inbound messages on AI handled conversations, records tokens and cost per run, and escalates to humans through the inbox. A playground endpoint runs the same pipeline without sending.

### integrations

Connector framework for Shopify (OAuth, order, checkout and customer webhooks, abandoned cart detection), WooCommerce, Razorpay, Stripe, generic REST, generic webhook with JSON path mapping, and SMTP (includes a small SMTP client). Inbound webhooks are signature verified, deduplicated by external event id and processed on the `integration` queue into normalized order, payment and cart domain events that update contact commerce fields. Health checks run every 15 minutes.

### developer-api

Outbound webhook subscriptions with secrets shown once, signed deliveries (`t=,v1=` HMAC over timestamp and body), a persisted retry schedule of eight attempts, replay, test pings and auto-disable after repeated failures. Also the public event catalog, signature verification guide, rate limit headers and API request metering for API keys. Versioning policy is in its README.

### billing

Plan catalog (free, starter, growth, enterprise) seeded idempotently, lazy trial subscriptions, plan changes, cancel and resume, invoices numbered from a PostgreSQL sequence, and Mock, Razorpay and Stripe payment providers with verified webhooks. `UsageService` is an append-only ledger with idempotency keys, Redis running totals, 80 and 100 percent alerts and `assertWithinLimit`. A daily locked cron expires trials and rolls periods. Platform billing never computes WhatsApp conversation charges.

### notifications

`NotificationsService.notify` stores per-user or organization-wide notifications, emits `notification.created` for the inbox socket and queues email for billing, security and integration alerts. Email senders: console, in-memory log for tests, SMTP when `SMTP_URL` is set. Plain function templates for invitations, verification, password reset, usage, payment and SLA mail.

### analytics

Overview (contacts, conversations, messages, campaigns, agents, AI, automations, revenue), campaign and agent tables, message time series, CSV export with formula injection escaping, and weekly scheduled report emails. Aggregations use Prisma `groupBy` plus parameterized SQL in `sql/`; overview responses are cached for 60 seconds.

### Enterprise additions (December 2026)

- **channels:** Meta Embedded Signup (`embedded-signup.service.ts`), a working Evolution adapter behind `EVOLUTION_ENABLED`, a 10 minute channel health cron and contract fixtures per adapter.
- **messaging:** inbound media downloads on the `media-download` queue, monthly message limits enforced on send, full text message search, `sql-time.ts` for UTC binding in raw SQL.
- **inbox:** snooze reopening, resolution SLA, and `InboxWorkerModule` so listeners run where events originate. Realtime emits travel through Redis (ADR 0012).
- **ai-agents:** `RunPreflightService` (turn limits, plan limit, monthly budget), `ConversationRateLimiter`, prompt injection delimiting, optional PII masking, run audit and feedback endpoints.
- **knowledge-base:** PDF and DOCX extraction in a worker thread, `VectorStoreFactory` selecting pgvector (separate `vectors` schema) or array similarity.
- **billing:** GST invoices, proration, printable HTML invoices, webhook replay protection, trial end and past due policies.
- **notifications:** per user read state for organization wide notifications, preferences, SMTP delivery through the integrations SMTP client.
- **integrations and automation:** Google Sheets connector with OAuth and a `google_sheets_append` workflow node, Postgres fallback for abandoned carts.
- **developer-api:** `schemaVersion` on envelopes, per event payload examples, encrypted custom headers, delivery durations.
- **plan limits:** contacts (not for inbound messages), members, channels, workflows, campaigns per month, messages and AI runs.

### Growth, commerce and enterprise modules (December 2026)

- **links:** tracked short links (`/l/:code`, Redis-cached redirect, asynchronous click recording on `link-click`), bot filtering, and last click revenue attribution emitting `link.clicked` and `link.conversion` (ADR 0016). Read first: `links.service.ts`, `services/link-attribution.service.ts`.
- **growth:** click to chat entry links (`/w/:slug` to wa.me with a reference token), a dependency free QR encoder (`qr/`), the embeddable website widget (`/widget/v1.js`) with origin restricted config and consented opt in, and a growth summary. Read first: `entry-links/growth-attribution.listener.ts`, `widgets/widget-script.ts`.
- **campaigns/ab:** deterministic variant assignment, winner selection, z test, holdout release and reconciliation (ADR 0017); `campaign-retarget.service.ts` builds follow up drafts from engagement segment rules (`segments/rules/segment-engagement.ts`).
- **automation/templates:** the ready-made flow library (COD confirmation, COD to prepaid, order and shipping updates, review requests, abandoned cart, welcome, winback), installed as drafts. Commerce node handlers call `integrations/commerce-actions.service.ts` (Shopify Admin and Razorpay payment links). `wait_for_reply` matches button reply ids.
- **inbox automations:** business hours (`business-hours.ts`), away and greeting messages, keyword auto replies (`auto-reply-matcher.ts`), and CSAT surveys (`csat-*.service.ts`). Every automation claims its work in Redis before sending because the inbox runs in both processes.
- **catalog:** product catalogs (manual or Shopify), Shopify GraphQL import with throttle awareness, Meta `items_batch` sync, and `getForMessaging` for product messages.
- **whatsapp-flows:** Flow JSON drafts, the Meta lifecycle (create, asset upload, publish, deprecate, preview), flow tokens, and response capture with attribute mapping. `core/` is shared with messaging so responses are recorded in the worker.
- **messaging rich content:** ten structured message types validated against Meta limits (`rich-content.validator.ts`), carousel, offer, coupon, catalog and flow template parameters, and Click to WhatsApp ad referrals (`ad-referral.service.ts`).
- **sso:** OIDC and SAML connections, DNS domain verification, just in time provisioning and enforcement (ADR 0015). **organizations/agency:** client organizations with capped implicit access. **auth/platform-admin-gate.service.ts:** step up MFA and the IP allowlist for operator routes.
- **messaging ad attribution:** `ad-attribution.service.ts` credits `order.created` to the latest Click to WhatsApp ad conversation in the window (`ad_conversions`, event `ad.conversion`), and the referral summary reports conversions and revenue per source (ADR 0016 addendum).
- **campaigns carousel:** `campaign-carousel.ts` fills carousel card body, url button and header media parameters from `card.{n}.*` mapping keys.
- **organizations/agency billing:** `agency-billing.service.ts` serves the read only consolidated billing view with grouped queries.
- **sso rollover and logout:** `saml/idp-certificate.ts` (trusted certificate set, expiry, warnings), `saml/saml-logout.ts` and `saml-logout.service.ts` (SP initiated single logout) (ADR 0015 addendum).
- **knowledge-base OCR:** `indexing/pdf-ocr.ts` OCRs PDFs without a text layer through pdftoppm and tesseract when `OCR_ENABLED=true`.
- **load-tests/k6:** hot path scenarios with SLO thresholds; baselines in `load-tests/results/`. **scripts/rehearsal:** a full business day driven over HTTP against the running app, including a Socket.IO check of cross process realtime delivery.

## Request lifecycle cheat sheet

1. `ThrottlerGuard` rate limits by IP.
2. `AuthGuard` authenticates (Bearer JWT or `x-api-key`) and resolves `request.organizationId`.
3. `PermissionsGuard` checks `@RequirePermissions`.
4. `ValidationPipe` validates and strips the DTO.
5. `IdempotencyInterceptor` replays stored responses for `@Idempotent` handlers; `TenantContextInterceptor` scopes Row Level Security; metrics and timeout interceptors wrap the handler.
6. Controller calls a service; the service persists, emits domain events and enqueues jobs.
7. Listeners in the API process enqueue follow-up jobs; processors in the worker process do the heavy work.

## Where to add things

- A new permission: `rbac/permissions.catalog.ts` and the relevant system roles.
- A new queue: `infra/queue/queue-names.ts`, a processor in the owning domain, registration in that domain's worker module.
- A new domain event: `common/events/event-names.ts` (or a namespaced string for domain-local events), emit via `DomainEventPublisher`.
- A new table: the domain's `.prisma` file, then `pnpm prisma:migrate --name <change>`.
- A new provider or connector: implement the domain's interface (`channels/providers`, `integrations/connectors`, `ai-agents/llm`) and register it in the registry.

## Frontend (`frontend/`)

Next.js App Router application; conventions and commands are in `frontend/README.md`, the design direction in `PRODUCT.md` and `.impeccable/surfaces/frontend.md`.

| Path | Purpose |
| --- | --- |
| `src/app/session/[action]/route.ts` | Same origin route handlers that keep the refresh token in an httpOnly cookie (login, MFA, register, SSO exchange, refresh, logout) |
| `src/proxy.ts` | Sends signed out visitors to sign in before the shell renders |
| `src/lib/api/` | Typed client over the generated OpenAPI schema, `apiFetch`, `ApiError` |
| `src/lib/auth/` | In memory access token with single flight refresh, auth context (user, workspace, permissions) |
| `src/components/ui/` | Shared primitives, including the boxed listing reserved for urgent items |
| `src/features/inbox/` | Three column inbox, realtime socket that patches caches in place, composer with saved replies and the template path when the 24 hour window is closed |
| `src/features/contacts/`, `campaigns/` | Contacts, import, segments builder, campaign editor with A/B and retargeting, funnel and recipients |
| `src/features/automations/`, `ai-agents/` | React Flow builder with orthogonal connectors and per node forms, executions, agents, playground, knowledge sources |
| `src/features/settings/` | Account, MFA, sessions, team and roles, API keys, webhooks, SSO, billing, agency, privacy, audit, notifications |
| `src/features/channels/`, `growth/`, `analytics/` | Channels with Embedded Signup, templates, flows, catalog, integrations, entry links and widgets, analytics with SVG charts |
| `e2e/` | Playwright specs; `stack.sh` runs them against an isolated real backend |
