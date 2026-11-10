# ADR 0001: PostgreSQL over MongoDB

Status: Accepted
Date: 2026-11-08

## Context

The product manages tenants, members, roles, contacts, conversations, messages, campaigns, recipients, workflow executions, usage ledgers and invoices. Nearly every feature joins across these entities, needs uniqueness guarantees per tenant, and feeds reporting queries.

## Decision

Use PostgreSQL as the only system of record. Use JSON columns for genuinely flexible data (contact attributes, workflow definitions, provider payloads, settings).

## Alternatives considered

- MongoDB (MERN): flexible documents, weaker guarantees for tenant scoped uniqueness and multi-entity transactions, awkward reporting.
- PostgreSQL plus a document store: two systems to operate before any scale justifies it.

## Consequences

- Foreign keys, unique constraints and transactions give correctness for free in campaigns, billing and messaging.
- Reporting is plain SQL and Prisma `groupBy`.
- Flexibility is preserved with `Json` columns where the shape is tenant defined.
- A dedicated analytical store is deferred until volume requires it.
