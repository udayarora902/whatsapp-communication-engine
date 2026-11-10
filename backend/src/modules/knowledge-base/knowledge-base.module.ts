import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { LlmModule } from '../ai-agents/llm/llm.module';
import { ContentLoaderService } from './indexing/content-loader.service';
import { DOCUMENT_EXTRACTOR } from './indexing/document-extractor';
import { KnowledgeIndexingService } from './indexing/knowledge-indexing.service';
import { LibraryDocumentExtractor } from './indexing/library.document-extractor';
import { KnowledgeSourcesController } from './knowledge-sources.controller';
import { KnowledgeSourcesService } from './knowledge-sources.service';
import { RetrievalService } from './retrieval/retrieval.service';
import { VectorStoreFactory, VectorStoreSetting } from './retrieval/vector-store.factory';
import { VECTOR_STORE } from './retrieval/vector-store.interface';

@Module({
  imports: [LlmModule],
  controllers: [KnowledgeSourcesController],
  providers: [
    KnowledgeSourcesService,
    ContentLoaderService,
    KnowledgeIndexingService,
    RetrievalService,
    { provide: DOCUMENT_EXTRACTOR, useFactory: () => new LibraryDocumentExtractor() },
    {
      provide: VECTOR_STORE,
      inject: [ConfigService, PrismaService],
      useFactory: (config: ConfigService, prisma: PrismaService) =>
        VectorStoreFactory.create(config.get<VectorStoreSetting>('ai.vectorStore'), prisma),
    },
  ],
  exports: [KnowledgeSourcesService, RetrievalService, KnowledgeIndexingService],
})
export class KnowledgeBaseModule {}
