# ADR 0008: Local Postgres now, Supabase later, embeddings in arrays until pgvector

Status: Accepted
Date: 2026-11-08

## Context

The Supabase organisation is on the free plan and already holds two projects, so a third project cannot be created yet. The development machine runs PostgreSQL 14 and Redis locally with under 1 GB available for data. pgvector is not installed locally.

## Decision

Develop against the local PostgreSQL and Redis. Keep the database host swappable through `DATABASE_URL` and `DIRECT_URL` only. Store knowledge chunk embeddings as `double precision[]` with cosine similarity computed in SQL or application code behind a `VectorStore` interface. When Supabase (which ships pgvector) becomes the host, add a `vector` column migration and enable `PgVectorStore` via `VECTOR_STORE=pgvector`.

## Consequences

- No code depends on Supabase specific features.
- Vector search is adequate for small knowledge bases and clearly marked for upgrade.
- Test databases are plain Postgres databases named `whatsapp_communication_engine_test_<domain>` so suites run in isolation.

## Update 2026-11-09: pgvector without Prisma drift

Vectors live in a separate `vectors` schema that Prisma does not manage (`vectors.knowledge_chunk_embeddings` with an HNSW cosine index). `pnpm db:enable-pgvector` creates it when the extension is available and backfills existing chunks. With `VECTOR_STORE=pgvector` the app uses it and falls back to array similarity with a warning when the table is missing. All databases run with `timezone = UTC`.
