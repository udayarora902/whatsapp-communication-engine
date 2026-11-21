# WhatsApp Communication Engine

Multi-tenant WhatsApp customer engagement and automation platform: campaigns, shared team inbox, customer journeys, AI support agents, integrations, analytics and billing.

## Repository layout

```
backend/    NestJS modular monolith (API and worker processes), Prisma schema, tests
frontend/   Next.js application (not started; see frontend/README.md)
docs/       Architecture, conventions, decisions, security, runbook, code map
```

## Quick start (backend)

Prerequisites: Node 22, pnpm 10 or newer, PostgreSQL 14 or newer, Redis 7 or newer.

```
cd backend
cp .env.example .env
pnpm install
pnpm prisma:migrate
pnpm prisma:seed
pnpm start:dev          # API, Swagger at http://localhost:3000/docs
pnpm start:worker:dev   # background workers
```

Run the tests:

```
pnpm test               # unit
pnpm test:e2e           # end-to-end (uses .env.test and the whatsapp_communication_engine_test database)
pnpm check:lines        # enforces the 300 line file limit
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Code map](docs/CODEMAP.md)
- [Engineering conventions](docs/CONVENTIONS.md)
- [Engineering principles (what we apply and what we defer)](docs/ENGINEERING_PRINCIPLES.md)
- [Architecture decision records](docs/decisions/README.md)
- [Security model](docs/SECURITY.md)
- [Open source inventory and licensing](docs/OPEN_SOURCE_INVENTORY.md)
- [Runbook](docs/RUNBOOK.md)
- [Testing guide (automated, rehearsal, real WhatsApp, real commerce, free staging)](docs/TESTING_GUIDE.md)

## Product scope

The product requirements document describes twelve modules. The backend implements all of them as domain modules under `backend/src/modules`: authentication and organizations, WhatsApp channel management, messaging engine, contact CRM, campaigns, visual automation engine, shared inbox, AI agent platform, integrations, analytics, billing, and the developer platform.

Beyond the PRD, it adds what a commerce focused WhatsApp platform needs: tracked links with revenue attribution, campaign A/B tests and retargeting, ready-made Shopify flows (COD confirmation, COD to prepaid, shipping updates, abandoned carts, reviews, winback), inbox automations (business hours, away and keyword replies, CSAT), click to chat links, QR codes and a website widget, rich interactive and catalog messages, WhatsApp Flows, Click to WhatsApp ad attribution, product catalog sync, SSO with OIDC and SAML, agency workspaces, MFA, Row Level Security, GDPR export and erasure, metrics, tracing and load tests.
