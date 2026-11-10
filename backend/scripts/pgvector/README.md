# pgvector storage for knowledge embeddings

By default knowledge chunk embeddings live in `knowledge_chunks.embedding` (`double precision[]`)
and similarity is computed by `PgArrayVectorStore` (ADR 0008). That keeps working everywhere and is
adequate for small knowledge bases. On a host that ships the pgvector extension (Supabase, most
managed Postgres offerings) you can switch to an HNSW indexed store without touching the Prisma
schema.

## How it avoids Prisma drift

Prisma manages only the `public` schema. The vectors live in a separate schema:

```
vectors.knowledge_chunk_embeddings (
  chunk_id        uuid primary key references public.knowledge_chunks(id) on delete cascade,
  organization_id uuid not null,
  source_id       uuid not null,
  embedding       vector(N) not null,
  model           text
)
```

with an HNSW index (`vector_cosine_ops`) on `embedding` and a btree index on
`(organization_id, source_id)`. `prisma migrate` never sees this schema, so there is nothing to
drift. The array column keeps being written as well, which makes falling back free.

## Enable

1. Pick the dimension of your embeddings model: OpenAI `text-embedding-3-small` is 1536 (the
   default), Gemini `gemini-embedding-001` as configured here is 768, the mock provider is 64.
2. Apply the script (requires `psql` and pgvector 0.5 or newer for HNSW):

   ```
   DATABASE_URL="postgresql://..." EMBEDDING_DIMENSIONS=1536 scripts/pgvector/enable.sh
   ```

   The script is idempotent. It fails with a clear message when the extension is not available,
   creates the `vectors` schema and table, and backfills rows for chunks that were already indexed.

3. Set `VECTOR_STORE=pgvector` and restart the API and worker processes.

At startup `VectorStoreFactory` checks `information_schema` for the table and reads the column
dimension and the schema the extension lives in. If the table is missing it logs a warning and
uses the array store, so a misconfiguration never breaks search.

## Operating notes

- Changing the embeddings model to one with a different dimension requires recreating the table
  (`DROP SCHEMA vectors CASCADE`, then run the script with the new dimension) and reindexing the
  sources (`POST /api/v1/knowledge/sources/:id/reindex`). Until then queries with the wrong
  dimension return no passages and indexing fails with `VECTOR_DIMENSION_MISMATCH`.
- Deleting a source or reindexing it removes stale vector rows through the foreign key cascade.
- Every query filters by `organization_id` on both the vector row and the joined chunk.
- The e2e suite `test/knowledge-base-pgvector.e2e-spec.ts` runs automatically when the database
  server has the extension and is reported as skipped otherwise.
