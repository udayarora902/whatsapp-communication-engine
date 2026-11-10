-- Enables pgvector storage for knowledge chunk embeddings in a dedicated "vectors" schema.
-- Prisma only manages the public schema, so nothing here appears as migration drift.
-- Apply with scripts/pgvector/enable.sh, which sets the psql variable "dims" (default 1536).
-- Every statement is idempotent; re-running the script also backfills missing rows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    RAISE EXCEPTION 'The pgvector extension is not installed on this PostgreSQL server';
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS vectors;

-- On hosts where the extension already lives in another schema (Supabase uses "extensions")
-- this is a no-op; the application discovers the extension schema at startup.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA vectors;

SET search_path = vectors, public, extensions;

CREATE TABLE IF NOT EXISTS vectors.knowledge_chunk_embeddings (
  chunk_id uuid PRIMARY KEY REFERENCES public.knowledge_chunks(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  source_id uuid NOT NULL,
  embedding vector(:dims) NOT NULL,
  model text
);

CREATE INDEX IF NOT EXISTS knowledge_chunk_embeddings_embedding_hnsw
  ON vectors.knowledge_chunk_embeddings USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS knowledge_chunk_embeddings_organization_id
  ON vectors.knowledge_chunk_embeddings (organization_id, source_id);

-- Chunks indexed before pgvector was enabled already carry their vectors in the
-- double precision array column, which pgvector can cast directly.
INSERT INTO vectors.knowledge_chunk_embeddings (chunk_id, organization_id, source_id, embedding, model)
SELECT c.id, c."organizationId", c."sourceId", c.embedding::vector, c."embeddingModel"
FROM public.knowledge_chunks c
WHERE cardinality(c.embedding) = :dims
ON CONFLICT (chunk_id) DO NOTHING;
