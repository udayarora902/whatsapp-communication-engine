import { Module } from '@nestjs/common';
import { PrivacyModule } from './privacy.module';
import { PrivacyProcessor } from './processors/privacy.processor';

@Module({
  imports: [PrivacyModule],
  providers: [PrivacyProcessor],
})
export class PrivacyWorkerModule {}
