import { Prisma } from '@prisma/client';

export const PGVECTOR_SCHEMA = 'vectors';
export const PGVECTOR_TABLE = 'knowledge_chunk_embeddings';

export interface EmbeddingRow {
  chunkId: string;
  organizationId: string;
  sourceId: string;
  embedding: number[];
  model: string | null;
}

export interface PgVectorSearchSqlParams {
  organizationId: string;
  sourceIds: string[];
  queryVector: number[];
  topK: number;
}

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

// The extension schema comes from pg_extension, never from user input, but it is still
// validated because it is spliced into the statement as an identifier.
export function quoteIdentifier(name: string): string {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

// pgvector parses its text form, "[1,2,3]". Non finite numbers have no representation there.
export function toVectorLiteral(vector: number[]): string {
  if (vector.length === 0 || vector.some((v) => !Number.isFinite(v))) {
    throw new Error('Embedding vectors must be non empty and contain only finite numbers');
  }
  return `[${vector.join(',')}]`;
}

function vectorType(extensionSchema: string): Prisma.Sql {
  return Prisma.raw(`${quoteIdentifier(extensionSchema)}.vector`);
}

function cosineOperator(extensionSchema: string): Prisma.Sql {
  return Prisma.raw(`OPERATOR(${quoteIdentifier(extensionSchema)}.<=>)`);
}

const TABLE = Prisma.raw(`${PGVECTOR_SCHEMA}.${PGVECTOR_TABLE}`);

export function buildTableExistsSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = ${PGVECTOR_SCHEMA} AND table_name = ${PGVECTOR_TABLE}
    ) AS "exists"
  `;
}

// For a vector column atttypmod holds the declared dimension count.
export function buildColumnInfoSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT a.atttypmod AS dimensions, n.nspname AS "extensionSchema"
    FROM pg_attribute a
    JOIN pg_type t ON t.oid = a.atttypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE a.attrelid = to_regclass(${`${PGVECTOR_SCHEMA}.${PGVECTOR_TABLE}`})
      AND a.attname = 'embedding'
  `;
}

export function buildUpsertSql(rows: EmbeddingRow[], extensionSchema: string): Prisma.Sql {
  const type = vectorType(extensionSchema);
  const values = rows.map(
    (row) => Prisma.sql`(
      ${row.chunkId}::uuid, ${row.organizationId}::uuid, ${row.sourceId}::uuid,
      ${toVectorLiteral(row.embedding)}::${type}, ${row.model}
    )`,
  );
  return Prisma.sql`
    INSERT INTO ${TABLE} (chunk_id, organization_id, source_id, embedding, model)
    VALUES ${Prisma.join(values)}
    ON CONFLICT (chunk_id) DO UPDATE SET
      organization_id = EXCLUDED.organization_id,
      source_id = EXCLUDED.source_id,
      embedding = EXCLUDED.embedding,
      model = EXCLUDED.model
  `;
}

// Cosine distance ordering uses the HNSW index; the organization filter is applied on both
// the embedding row and the joined chunk so a mismatched row can never leak across tenants.
export function buildSearchSql(
  params: PgVectorSearchSqlParams,
  extensionSchema: string,
): Prisma.Sql {
  const type = vectorType(extensionSchema);
  const op = cosineOperator(extensionSchema);
  const query = toVectorLiteral(params.queryVector);
  return Prisma.sql`
    SELECT c.id, c."sourceId", s.name AS "sourceName", c.index, c.content,
      1 - (e.embedding ${op} ${query}::${type}) AS score
    FROM ${TABLE} e
    JOIN knowledge_chunks c ON c.id = e.chunk_id
    JOIN knowledge_sources s ON s.id = c."sourceId"
    WHERE e.organization_id = ${params.organizationId}::uuid
      AND c."organizationId" = ${params.organizationId}::uuid
      AND e.source_id = ANY(${params.sourceIds}::uuid[])
    ORDER BY e.embedding ${op} ${query}::${type}
    LIMIT ${params.topK}
  `;
}

// Splits a SQL script into statements, keeping dollar quoted bodies (DO blocks) intact and
// dropping comment only fragments. Used to apply enable.sql through Prisma in tests.
export function splitSqlStatements(script: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inDollar = false;
  for (const line of script.split('\n')) {
    const trimmed = line.trim();
    if (!inDollar && (trimmed.startsWith('--') || trimmed.length === 0)) {
      continue;
    }
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) {
      inDollar = !inDollar;
    }
    if (!inDollar && trimmed.endsWith(';')) {
      statements.push(current.trim().replace(/;$/, ''));
      current = '';
    }
  }
  if (current.trim().length > 0) {
    statements.push(current.trim());
  }
  return statements;
}
