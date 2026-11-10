import { RetrievedChunk } from '../knowledge-base.contracts';

export interface VectorSearchParams {
  organizationId: string;
  sourceIds: string[];
  queryVector: number[];
  topK: number;
}

export interface VectorUpsertParams {
  organizationId: string;
  sourceId: string;
  model: string;
  chunks: Array<{ id: string; embedding: number[] }>;
}

export interface VectorStore {
  readonly kind: string;
  search(params: VectorSearchParams): Promise<RetrievedChunk[]>;
  // Stores that keep vectors outside knowledge_chunks implement this. It runs after the chunk
  // rows are committed, and stale rows disappear through the foreign key cascade.
  upsert?(params: VectorUpsertParams): Promise<void>;
}

export const VECTOR_STORE = Symbol('VECTOR_STORE');
