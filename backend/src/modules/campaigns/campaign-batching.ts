// Pure timing helpers shared by the orchestration and batch processors.

export const MIN_THROTTLE_PER_SECOND = 1;
export const MAX_THROTTLE_PER_SECOND = 80;
export const MIN_BATCH_SIZE = 100;
export const MAX_BATCH_SIZE = 2000;

export function clampThrottle(value: number): number {
  if (!Number.isFinite(value)) {
    return MIN_THROTTLE_PER_SECOND;
  }
  return Math.min(MAX_THROTTLE_PER_SECOND, Math.max(MIN_THROTTLE_PER_SECOND, Math.floor(value)));
}

// Batch n may start once all previous batches have had time to drain at the configured rate.
// Batch 0 starts immediately; batch n is delayed by n * batchSize / throttle seconds.
export function computeBatchDelayMs(
  batchNumber: number,
  batchSize: number,
  throttlePerSecond: number,
): number {
  if (batchNumber <= 0) {
    return 0;
  }
  const throttle = clampThrottle(throttlePerSecond);
  return Math.floor((batchNumber * batchSize * 1000) / throttle);
}

// Pause between two consecutive sends inside one batch so a single batch never exceeds the rate.
export function computeSendIntervalMs(throttlePerSecond: number): number {
  return Math.ceil(1000 / clampThrottle(throttlePerSecond));
}

// Wall clock duration a batch of the given size needs at the configured rate.
export function computeBatchDurationMs(batchSize: number, throttlePerSecond: number): number {
  return Math.ceil((batchSize * 1000) / clampThrottle(throttlePerSecond));
}

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}
