# ADR 0003: Prisma as the data access layer with a multi-file schema

Status: Accepted
Date: 2026-11-08

## Context

We need type safe queries, migrations and a schema that many people can edit at once.

## Decision

Prisma 6 with the `prisma/schema/` folder (one file per domain). Raw SQL only through `Prisma.sql` tagged templates for analytics and similarity search. Prisma 6 is pinned rather than Prisma 7 because 7 changes configuration and driver adapters significantly and was released too recently to be the safe default.

## Alternatives considered

- TypeORM: weaker typing, more runtime surprises.
- Drizzle or Kysely: good SQL ergonomics but less mature migration tooling for a team workflow.

## Consequences

- Each domain owns its `.prisma` file; cross-domain relations are explicit.
- Migrations are generated with `prisma migrate dev` and applied with `migrate deploy`.
- Upgrading to Prisma 7 is a planned chore, not an emergency.
