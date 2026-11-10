import {
  clampThrottle,
  computeBatchDelayMs,
  computeBatchDurationMs,
  computeSendIntervalMs,
} from './campaign-batching';

describe('campaign batching', () => {
  it('clamps the throttle into the supported range', () => {
    expect(clampThrottle(0)).toBe(1);
    expect(clampThrottle(500)).toBe(80);
    expect(clampThrottle(20.7)).toBe(20);
    expect(clampThrottle(Number.NaN)).toBe(1);
  });

  it('starts batch zero immediately and spaces later batches by batch size over throttle', () => {
    expect(computeBatchDelayMs(0, 500, 20)).toBe(0);
    expect(computeBatchDelayMs(1, 500, 20)).toBe(25_000);
    expect(computeBatchDelayMs(3, 500, 20)).toBe(75_000);
    expect(computeBatchDelayMs(2, 1000, 80)).toBe(25_000);
  });

  it('keeps the overall rate when the delay and the per batch duration are combined', () => {
    const batchSize = 1000;
    const throttle = 50;
    const duration = computeBatchDurationMs(batchSize, throttle);
    expect(duration).toBe(20_000);
    expect(computeBatchDelayMs(1, batchSize, throttle)).toBe(duration);
    expect(computeBatchDelayMs(4, batchSize, throttle)).toBe(duration * 4);
  });

  it('derives the pause between sends from the throttle', () => {
    expect(computeSendIntervalMs(80)).toBe(13);
    expect(computeSendIntervalMs(20)).toBe(50);
    expect(computeSendIntervalMs(1)).toBe(1000);
  });
});
