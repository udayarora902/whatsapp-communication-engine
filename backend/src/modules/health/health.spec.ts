import { buildAppInfo } from './app-info';
import { evaluateQueueHealth, failedJobThreshold } from './queue-health';

const counts = (failed: number) => ({ waiting: 0, active: 0, delayed: 0, failed });

describe('queue readiness', () => {
  it('reports down when the queue connection is unreachable', () => {
    expect(evaluateQueueHealth(false, [], 10)).toEqual({ queues: { status: 'down' } });
  });

  it('stays up but degraded when a queue exceeds the failed threshold', () => {
    const result = evaluateQueueHealth(
      true,
      [
        { name: 'ai', counts: counts(11) },
        { name: 'automation', counts: counts(3) },
      ],
      10,
    );
    expect(result.queues).toMatchObject({
      status: 'up',
      state: 'degraded',
      degradedQueues: [{ queue: 'ai', failed: 11 }],
    });
  });

  it('is healthy at or below the threshold', () => {
    const result = evaluateQueueHealth(true, [{ name: 'ai', counts: counts(10) }], 10);
    expect(result.queues).toMatchObject({ status: 'up', state: 'healthy' });
  });

  it('reads the threshold from the environment with a safe default', () => {
    expect(failedJobThreshold({ READINESS_FAILED_JOB_THRESHOLD: '25' })).toBe(25);
    expect(failedJobThreshold({ READINESS_FAILED_JOB_THRESHOLD: 'nope' })).toBe(1000);
    expect(failedJobThreshold({})).toBe(1000);
  });
});

describe('buildAppInfo', () => {
  it('includes version, node version and commit sha', () => {
    const info = buildAppInfo({ GIT_SHA: 'abc123', NODE_ENV: 'test' });
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.nodeVersion).toBe(process.version);
    expect(info.commitSha).toBe('abc123');
    expect(info.environment).toBe('test');
  });

  it('returns null commit sha when unset', () => {
    expect(buildAppInfo({}).commitSha).toBeNull();
  });
});
