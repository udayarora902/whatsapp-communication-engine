# Open Source Inventory

Every third party component the backend depends on or evaluated, with its license and our decision. Runtime dependencies are listed by purpose rather than exhaustively; `pnpm licenses list` produces the full SBOM.

## Adopted (runtime)

| Component | License | Use |
| --- | --- | --- |
| NestJS (`@nestjs/*`) | MIT | Application framework, DI, guards, Swagger, WebSockets, scheduling, Terminus health |
| Prisma (`prisma`, `@prisma/client`) | Apache 2.0 | ORM and migrations |
| BullMQ | MIT | Job queues |
| ioredis | MIT | Redis client |
| Socket.IO | MIT | Realtime inbox |
| pino, pino-http, nestjs-pino | MIT | Structured logging |
| argon2 | MIT | Password hashing |
| passport, passport-jwt, @nestjs/jwt | MIT | Token handling |
| class-validator, class-transformer | MIT | DTO validation |
| Handlebars | MIT | Message personalization |
| libphonenumber-js | MIT | Phone normalization |
| helmet | MIT | Security headers |
| undici | MIT | HTTP client |
| uuid | MIT | Identifiers |
| @anthropic-ai/sdk | MIT | Anthropic provider adapter |
| PostgreSQL | PostgreSQL License | Primary database |
| Redis | RSALv2 / SSPL (Redis 7.4 and later) or BSD (7.2 and earlier) | Queues and cache. We use it as an unmodified service, which both licenses permit. Valkey (BSD) is a drop-in alternative if distribution terms ever matter |

## Adopted (development)

| Component | License | Use |
| --- | --- | --- |
| TypeScript | Apache 2.0 | Language |
| Jest, ts-jest, supertest | MIT | Tests |
| ESLint, Prettier | MIT | Lint and format |
| dotenv | BSD-2-Clause | Test environment loading |
| pino-pretty | MIT | Development log output |

## Evaluated

| Project | License | Decision |
| --- | --- | --- |
| Evolution API | Apache 2.0 with additional usage notification and branding conditions in the repository | Rejected for production. Skeleton adapter retained for research behind the provider interface (ADR 0004) |
| Baileys | MIT | Protocol research only. Using it for commercial messaging violates WhatsApp terms |
| Chatwoot | MIT (application) with enterprise folder under a separate commercial license | Rejected as an embedded component. Its inbox UX informed our data model (teams, assignment, labels, saved replies). Reuse would couple us to a Rails stack |
| n8n | Sustainable Use License (fair-code) | Rejected as the customer facing workflow engine (ADR 0005) |
| React Flow (xyflow) | MIT | Adopted for the future frontend editor |
| Dify | Apache 2.0 with additional conditions (multi-tenant SaaS restriction without permission) | Rejected for embedding. Agent, tool and knowledge concepts informed our design |
| Flowise | Apache 2.0 | Not adopted. Our agent runner is small and purpose built; re-evaluate for visual AI orchestration |
| pgvector | PostgreSQL License | Planned once the database host provides it (ADR 0008) |
| MinIO | AGPL v3 | Not adopted for production. The storage interface targets any S3 compatible service; MinIO may be used for local development only, unmodified, which AGPL permits |
| Temporal | MIT | Not adopted now; candidate if workflow durability needs outgrow BullMQ |
| OpenTelemetry, Prometheus, Grafana | Apache 2.0, Apache 2.0, AGPL v3 | Planned for observability. Grafana used as an unmodified service |
| k6 | AGPL v3 | Planned for load testing as a tool, not embedded |

## Policy

1. Prefer MIT, Apache 2.0 and BSD.
2. Read the actual LICENSE file of the repository, not the package registry summary.
3. Anything fair-code, source-available or with additional conditions needs explicit sign-off before it is imported.
4. Record the decision here when a dependency is added, replaced or removed.
5. `pnpm audit` and image scanning run in CI before release.
