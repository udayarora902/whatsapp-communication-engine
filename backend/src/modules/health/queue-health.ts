import { HealthIndicatorResult } from '@nestjs/terminus';
import { QueueCounts } from '../../infra/observability/queue-inspector.service';

export const DEFAULT_FAILED_JOB_THRESHOLD = 1000;

// Read from process.env because the readiness threshold is an operational knob owned here,
// not part of the typed application config.
export function failedJobThreshold(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number.parseInt(env.READINESS_FAILED_JOB_THRESHOLD ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_FAILED_JOB_THRESHOLD;
}

// A pile of failed jobs is a signal for operators, not a reason to pull the pod out of rotation,
// so the indicator stays up and reports a degraded state instead.
export function evaluateQueueHealth(
  reachable: boolean,
  counts: Array<{ name: string; counts: QueueCounts }>,
  threshold: number,
): HealthIndicatorResult {
  if (!reachable) {
    return { queues: { status: 'down' } };
  }
  const degraded = counts
    .filter((entry) => entry.counts.failed > threshold)
    .map((entry) => ({ queue: entry.name, failed: entry.counts.failed }));
  return {
    queues: {
      status: 'up',
      state: degraded.length > 0 ? 'degraded' : 'healthy',
      failedJobThreshold: threshold,
      ...(degraded.length > 0 ? { degradedQueues: degraded } : {}),
    },
  };
}
