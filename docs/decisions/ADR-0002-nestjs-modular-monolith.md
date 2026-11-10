# ADR 0002: NestJS modular monolith with a separate worker process

Status: Accepted
Date: 2026-11-08

## Context

The system has many bounded domains (auth, messaging, contacts, campaigns, inbox, automation, AI, integrations, billing, analytics) and heavy background work (campaign sends, webhook ingestion, workflow steps, AI runs). Splitting into microservices on day one would multiply deployment and consistency problems.

## Decision

One NestJS codebase organised as a modular monolith. Two entry points: `main.ts` (HTTP and Socket.IO) and `worker.main.ts` (BullMQ processors and cron). Domain modules are shared; only `*-worker.module.ts` files differ between the two processes.

## Alternatives considered

- Plain Express: no module boundaries, no dependency injection, guards and interceptors would be hand rolled.
- Microservices: premature; one database and in-process events are simpler and faster to build and debug.

## Consequences

- Clear ownership per folder; parallel development without merge conflicts.
- Workers scale independently of the API.
- Later extraction of a domain into its own service is possible because domains talk through contracts, events and queues rather than direct table access across boundaries.
