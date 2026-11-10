# ADR 0011: 300 line file limit and module ownership rules

Status: Accepted
Date: 2026-11-08

## Context

The codebase is built by several people and coding agents in parallel. Large files become merge hot spots and hide responsibilities.

## Decision

No source file over 300 lines, enforced by `pnpm check:lines`. Each domain folder is owned by one stream of work; shared files (`domain-modules.ts`, the permission catalog, event names, the Prisma schema) change through the platform owner. Cross-domain dependencies go through exported services with stable signatures or through domain events.

## Consequences

- Services split by aggregate and responsibility; controllers split by resource.
- Parallel development without conflicts, verified during the initial build where eight domains were implemented concurrently.
