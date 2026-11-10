import { Module } from '@nestjs/common';
import { LlmProviderRegistry } from './llm-provider.registry';

// Shared by the AI agents domain (chat) and the knowledge base domain (embeddings).
@Module({
  providers: [LlmProviderRegistry],
  exports: [LlmProviderRegistry],
})
export class LlmModule {}
