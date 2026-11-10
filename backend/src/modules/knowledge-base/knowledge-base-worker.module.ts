import { Module } from '@nestjs/common';
import { KnowledgeIndexProcessor } from './indexing/knowledge-index.processor';
import { KnowledgeBaseModule } from './knowledge-base.module';

@Module({
  imports: [KnowledgeBaseModule],
  providers: [KnowledgeIndexProcessor],
})
export class KnowledgeBaseWorkerModule {}
