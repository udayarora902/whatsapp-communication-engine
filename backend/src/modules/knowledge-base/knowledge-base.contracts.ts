export interface RetrievedChunk {
  chunkId: string;
  sourceId: string;
  sourceName: string;
  index: number;
  content: string;
  score: number;
}

export interface RetrievalOptions {
  sourceIds?: string[];
  topK?: number;
}

export interface KnowledgeRetrievalPort {
  search(
    organizationId: string,
    query: string,
    options?: RetrievalOptions,
  ): Promise<RetrievedChunk[]>;
}

export interface KnowledgeIndexJobData {
  organizationId: string;
  sourceId: string;
}
