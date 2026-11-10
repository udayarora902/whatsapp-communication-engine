import { Module } from '@nestjs/common';
import { PrivacyErasureService } from './privacy-erasure.service';
import { PrivacyExportService } from './privacy-export.service';
import { PrivacyJobRunner } from './privacy-job.runner';
import { PrivacyRequestsService } from './privacy-requests.service';
import { PrivacyController } from './privacy.controller';

// Data subject requests (export and erasure). The API records requests and enqueues PRIVACY
// jobs; the job runner is provided here so the worker module only adds the processor.
@Module({
  controllers: [PrivacyController],
  providers: [
    PrivacyRequestsService,
    PrivacyExportService,
    PrivacyErasureService,
    PrivacyJobRunner,
  ],
  exports: [PrivacyJobRunner],
})
export class PrivacyModule {}
