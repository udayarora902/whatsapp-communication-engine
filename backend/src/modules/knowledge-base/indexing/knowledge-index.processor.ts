import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { KnowledgeIndexJobData } from '../knowledge-base.contracts';
import { KnowledgeIndexingService } from './knowledge-indexing.service';

// Failures are persisted on the source row by the indexing service, so the job itself always
// completes; a retry would only repeat the same failure against the same content.
@Processor(QUEUES.KNOWLEDGE_INDEX)
export class KnowledgeIndexProcessor extends WorkerHost {
  private readonly logger = new Logger(KnowledgeIndexProcessor.name);

  constructor(private readonly indexing: KnowledgeIndexingService) {
    super();
  }

  async process(job: Job<KnowledgeIndexJobData>): Promise<{ status: string } | null> {
    this.logger.debug({ jobId: job.id, sourceId: job.data.sourceId }, 'Indexing knowledge source');
    const result = await this.indexing.indexSource(job.data);
    return result ? { status: result.status } : null;
  }
}
