import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildColumnInfoSql,
  buildSearchSql,
  buildTableExistsSql,
  buildUpsertSql,
  quoteIdentifier,
  splitSqlStatements,
  toVectorLiteral,
} from './pgvector.sql';

const ORG = '11111111-1111-4111-8111-111111111111';
const SRC = '22222222-2222-4222-8222-222222222222';
const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('pgvector SQL builders', () => {
  it('formats vector literals and rejects invalid vectors', () => {
    expect(toVectorLiteral([1, -0.5, 2e-3])).toBe('[1,-0.5,0.002]');
    expect(() => toVectorLiteral([])).toThrow();
    expect(() => toVectorLiteral([1, Number.NaN])).toThrow();
    expect(() => toVectorLiteral([Number.POSITIVE_INFINITY])).toThrow();
  });

  it('only quotes safe identifiers', () => {
    expect(quoteIdentifier('extensions')).toBe('"extensions"');
    expect(() => quoteIdentifier('public; drop table x')).toThrow();
    expect(() => quoteIdentifier('Upper')).toThrow();
  });

  it('builds a parameterized, tenant filtered cosine search', () => {
    const sql = buildSearchSql(
      { organizationId: ORG, sourceIds: [SRC], queryVector: [0.1, 0.2], topK: 3 },
      'vectors',
    );
    const text = flat(sql.text);
    expect(text).toContain('FROM vectors.knowledge_chunk_embeddings e');
    expect(text).toContain('WHERE e.organization_id = $2::uuid AND c."organizationId" = $3::uuid');
    expect(text).toContain('e.source_id = ANY($4::uuid[])');
    expect(text).toContain('ORDER BY e.embedding OPERATOR("vectors".<=>) $5::"vectors".vector');
    expect(text).toContain('LIMIT $6');
    expect(text).toContain(
      '1 - (e.embedding OPERATOR("vectors".<=>) $1::"vectors".vector) AS score',
    );
    expect(sql.values).toEqual(['[0.1,0.2]', ORG, ORG, [SRC], '[0.1,0.2]', 3]);
  });

  it('qualifies the type and operator with the discovered extension schema', () => {
    const sql = buildSearchSql(
      { organizationId: ORG, sourceIds: [SRC], queryVector: [1], topK: 1 },
      'extensions',
    );
    expect(sql.sql).toContain('OPERATOR("extensions".<=>)');
    expect(sql.sql).toContain('::"extensions".vector');
  });

  it('builds a multi row upsert keyed on chunk_id', () => {
    const sql = buildUpsertSql(
      [
        { chunkId: 'c1', organizationId: ORG, sourceId: SRC, embedding: [1, 0], model: 'm' },
        { chunkId: 'c2', organizationId: ORG, sourceId: SRC, embedding: [0, 1], model: null },
      ],
      'vectors',
    );
    const text = flat(sql.text);
    expect(text).toContain(
      'INSERT INTO vectors.knowledge_chunk_embeddings (chunk_id, organization_id, source_id, embedding, model) VALUES',
    );
    expect(text).toContain('$4::"vectors".vector');
    expect(text).toContain('ON CONFLICT (chunk_id) DO UPDATE SET');
    expect(sql.values).toEqual(['c1', ORG, SRC, '[1,0]', 'm', 'c2', ORG, SRC, '[0,1]', null]);
  });

  it('checks for the table through information_schema and reads the column dimension', () => {
    const exists = buildTableExistsSql();
    expect(flat(exists.text)).toContain('FROM information_schema.tables');
    expect(exists.values).toEqual(['vectors', 'knowledge_chunk_embeddings']);
    const info = buildColumnInfoSql();
    expect(flat(info.text)).toContain('a.atttypmod AS dimensions');
    expect(info.values).toEqual(['vectors.knowledge_chunk_embeddings']);
  });

  it('splits scripts into statements while keeping DO blocks intact', () => {
    const script = readFileSync(join(__dirname, '../../../../scripts/pgvector/enable.sql'), 'utf8');
    const statements = splitSqlStatements(script);
    expect(statements[0]).toMatch(/^DO \$\$/);
    expect(statements[0]).toContain('RAISE EXCEPTION');
    expect(statements[0].endsWith('$$')).toBe(true);
    expect(statements.some((s) => s.includes('vector(:dims)'))).toBe(true);
    expect(statements.some((s) => s.includes('USING hnsw (embedding vector_cosine_ops)'))).toBe(
      true,
    );
    expect(statements.some((s) => s.startsWith('CREATE SCHEMA IF NOT EXISTS vectors'))).toBe(true);
    expect(statements.every((s) => !s.trim().endsWith(';'))).toBe(true);
  });
});
