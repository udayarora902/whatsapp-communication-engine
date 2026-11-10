import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { MediaDownloadHandler, MediaDownloadJobData } from '../media-download.handler';

@Processor(QUEUES.MEDIA_DOWNLOAD, { concurrency: 4 })
export class MediaDownloadProcessor extends WorkerHost {
  constructor(private readonly handler: MediaDownloadHandler) {
    super();
  }

  async process(job: Job<MediaDownloadJobData>): Promise<string> {
    return this.handler.handle(job);
  }
}
