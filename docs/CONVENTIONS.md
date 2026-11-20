# Engineering Conventions

These rules apply to every file in `backend/`. They exist so that many people (and coding agents) can work on the codebase in parallel without stepping on each other.

## Layout

```
backend/
  prisma/schema/            One .prisma file per domain. Migrations live in prisma/schema/migrations.
  src/config/               Typed configuration and environment validation.
  src/infra/                Technical building blocks: prisma, redis, queue, crypto, storage, http, logging.
  src/common/               Cross-cutting code: decorators, guards, filters, errors, events, dto, utils.
  src/modules/<domain>/     One folder per business domain (see docs/CODEMAP.md).
  src/modules/domain-modules.ts  Registry of API modules and worker modules. Do not edit casually.
  test/                     End-to-end tests (*.e2e-spec.ts) and test utilities.
  scripts/                  Repo tooling (line limit check and similar).
```

Inside a domain folder:

```
<domain>.module.ts          Providers, controllers, listeners for the API process.
<domain>-worker.module.ts   BullMQ processors and cron jobs for the worker process. Imports <domain>.module.ts.
<domain>.contracts.ts       Interfaces other domains are allowed to depend on.
dto/                        Request and response DTOs with class-validator decorators.
controllers/ or *.controller.ts
services/ or *.service.ts
processors/                 BullMQ processors (worker only).
listeners/                  EventEmitter2 listeners.
providers/ or adapters/     External system adapters (Meta Cloud API, Shopify, Anthropic, ...).
*.spec.ts                   Unit tests next to the code they test.
```

## File size

No file over 300 lines. Split by responsibility (service per aggregate, controller per resource, one processor per queue). `pnpm check:lines` enforces this. If a file legitimately cannot be split (a generated file, a large static catalog), add it to `LINE_LIMIT_ALLOWLIST` with a justification in the pull request.

## Style

- TypeScript strict mode. No `any` unless interfacing with untyped JSON, and then narrow immediately.
- Prettier formatting (`pnpm format`). Single quotes, trailing commas, 100 columns.
- Comments explain why, never what. No decorative comment banners, no emojis, no dashes used as bullet decoration inside comments. Plain sentences.
- Naming: `kebab-case.ts` files, `PascalCase` classes, `camelCase` members, `SCREAMING_SNAKE_CASE` constants.
- Imports: node built-ins first, then packages, then relative paths. Use `node:` prefix for built-ins.

## Tenancy

- Every tenant-owned table carries `organizationId`. Every query filters by it. Never trust an id from the client without also matching `organizationId`.
- `AuthGuard` resolves the organization from the `x-organization-id` header (or `:organizationId` route param) and attaches `request.principal` and `request.organizationId`.
- Controllers read the tenant via `@CurrentOrganizationId()`; never from the body.
- Routes that do not need a tenant (profile, auth) use `@SkipOrganizationScope()`.
- Storage keys are prefixed with the organization id. `StorageService.assertTenantKey` must be called before serving a key.

## Authorization

- Declare permissions with `@RequirePermissions(PERMISSIONS.X)` on handlers or controllers. The catalog lives in `src/modules/rbac/permissions.catalog.ts`.
- Add new permissions to the catalog and to the relevant system roles in `system-roles.ts`.
- Endpoints usable by API keys are explicitly marked with `@AllowApiKey()`. API keys only carry scopes from `API_KEY_SCOPES`.
- Service methods that take a `principal` call `AuthorizationService.assert` for business-level checks that a decorator cannot express (for example, agents may only act on conversations assigned to them).

## Errors

- Throw `DomainError` subclasses from `src/common/errors/domain.errors.ts`. Never throw raw strings.
- The global filter renders `{ error: { code, message, details, requestId } }`. Clients key off `code`.
- Do not leak provider payloads or stack traces in messages. Put sanitized context in `details`.

## Validation

- Every request body and query is a DTO class with class-validator decorators. `whitelist` and `forbidNonWhitelisted` are on globally, so undeclared fields are rejected.
- Phone numbers go through `normalizePhone` before storage. Only E.164 is stored.

## Database

- Prisma only. Raw SQL is allowed for analytics aggregations and segment evaluation, parameterized with `Prisma.sql` tagged templates, never string concatenation.
- Transactions through `PrismaService.runInTransaction`.
- Optimistic concurrency uses a `version` column where present (conversations). Updates include `where: { id, version }` and increment the version.
- Schema changes: add to the domain's `.prisma` file, run `pnpm prisma:migrate --name <change>`, commit the migration. Do not edit applied migrations.
- Never do unbounded `findMany`. Paginate with `PaginationQueryDto` or iterate with cursors in batches.
- Public pagination has two shapes. Page based lists take `page` and `pageSize` and return `{ items, page, pageSize, total, hasMore }`. Feeds that grow while being read (conversations, messages, timelines) take `cursor` and `limit` and return a `nextCursor`. Use cursor pagination whenever new rows arrive at the top of a list.

## Queues and workers

- Queue names come from `src/infra/queue/queue-names.ts`. Add new queues there.
- Job ids are deterministic where idempotency matters, so BullMQ deduplicates retries and double enqueues.
- BullMQ only accepts a colon in a custom job id when the id splits into exactly three parts. Use forms like `execution:{id}:step-{n}` or `campaign:{id}:batch-{n}`, or a plain UUID.
- Processors are idempotent. Re-running a job must not double-send or double-charge. Check persisted state before acting.
- Long waits are never implemented with one delayed job that holds state. Persist state in Postgres and schedule the next step as a new job.
- Failed jobs stay in the failed set (dead letter) for seven days. Processors classify errors as retryable or terminal and throw `UnrecoverableError` from bullmq for terminal ones.
- Cron jobs acquire a distributed lock (`DistributedLockService`) so multiple worker replicas do not run the same job twice.

## Events

- Domain events are emitted through `DomainEventPublisher` with names from `src/common/events/event-names.ts`.
- Listeners are thin: they enqueue jobs or write rows. Heavy work goes to processors.
- Events carry `organizationId` and plain JSON payloads. Never pass Prisma entities with relations.

## External calls

- All outbound HTTP goes through `HttpClientService` (timeouts, retries, exponential backoff, optional SSRF guard).
- URLs that come from tenants (webhooks, integrations, knowledge sources) are fetched with `enforcePublicTarget: true`.
- Provider credentials are encrypted at rest with `EncryptionService`. Never log them.
- Wrap flaky providers in a `CircuitBreaker`.

## Logging and audit

- Use the Nest `Logger` (backed by pino). Structured fields, no string interpolation of secrets.
- Security-relevant and admin actions call `AuditService.recordFor(principal, ...)`.
- Never log tokens, passwords, raw webhook signatures, or full customer payloads.

## Testing

- Unit tests (`*.spec.ts` beside the code) cover pure logic: permission evaluation, segment rules, workflow conditions, message normalization, billing math.
- End-to-end tests (`test/*.e2e-spec.ts`) go through HTTP with `TestApp` from `test/utils/test-app.ts` against the `whatsapp_communication_engine_test` database. They reset the database in `beforeAll`.
- Provider adapters are tested against the `MOCK` provider or recorded fixtures. Tests never call Meta, Shopify or AI providers.
- `pnpm test:all` must pass before a feature is considered done. See the Definition of Done in the PRD.

## Documentation

- Every new module gets a short section in `docs/CODEMAP.md`.
- Every significant choice gets an ADR in `docs/decisions/` using the existing template.
- Public API behaviour is documented through Swagger decorators so `/docs` stays accurate.
