import { Module } from '@nestjs/common';
import { AiAgentsModule } from './ai-agents.module';
import { AiRunProcessor } from './runner/ai-run.processor';

@Module({
  imports: [AiAgentsModule],
  providers: [AiRunProcessor],
})
export class AiAgentsWorkerModule {}
