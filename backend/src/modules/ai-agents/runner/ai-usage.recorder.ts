import { Injectable } from '@nestjs/common';
import { UsageService } from '../../billing/usage.service';

// Idempotency keys derive from the run id, so a retried job never double counts.
@Injectable()
export class AiUsageRecorder {
  constructor(private readonly usage: UsageService) {}

  async record(
    organizationId: string,
    runId: string,
    inputTokens: number,
    outputTokens: number,
  ): Promise<void> {
    const base = { organizationId, referenceType: 'ai_run', referenceId: runId };
    await this.usage.record({
      ...base,
      meter: 'AI_RUNS',
      quantity: 1,
      idempotencyKey: `ai-run:${runId}`,
    });
    if (inputTokens > 0) {
      await this.usage.record({
        ...base,
        meter: 'AI_INPUT_TOKENS',
        quantity: inputTokens,
        idempotencyKey: `ai-in:${runId}`,
      });
    }
    if (outputTokens > 0) {
      await this.usage.record({
        ...base,
        meter: 'AI_OUTPUT_TOKENS',
        quantity: outputTokens,
        idempotencyKey: `ai-out:${runId}`,
      });
    }
  }
}
