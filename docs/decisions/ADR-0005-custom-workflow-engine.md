# ADR 0005: Custom workflow engine instead of embedding n8n

Status: Accepted
Date: 2026-11-08

## Context

Customers need a visual journey builder. n8n is attractive but its Sustainable Use License forbids offering its editor as part of a commercial SaaS without a commercial agreement, and its execution model does not fit tenant scoped, long running customer journeys.

## Decision

Build a purpose made engine: versioned JSON definitions, one persisted execution per contact, one BullMQ job per step, delayed jobs for waits, reconciliation for lost jobs. The frontend will use React Flow (MIT) for editing.

## Alternatives considered

- n8n embedded: licensing blocker.
- Temporal: excellent durability but a heavy extra platform to operate for this stage.

## Consequences

- Full control over node types, permissions, tenant isolation and recovery.
- Engine correctness relies on our tests; the validator and evaluator are pure and heavily unit tested.
