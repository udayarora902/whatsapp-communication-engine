// Polling helpers for effects that happen asynchronously in the worker. A wait succeeds as soon as
// the probe returns a truthy value and fails with the last observed value after the timeout, so a
// failing step shows what the system looked like instead of a bare timeout.

export const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_INTERVAL_MS = 250;

export class WaitTimeoutError extends Error {
  constructor(label, timeoutMs, last, lastError) {
    super(`timed out after ${timeoutMs} ms waiting for ${label}`);
    this.last = last;
    this.lastError = lastError;
    this.response = lastError?.response;
  }
}

export async function waitFor(label, probe, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;
  let last;
  let lastError;
  for (;;) {
    try {
      last = await probe();
      lastError = undefined;
      if (last) {
        return last;
      }
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      throw new WaitTimeoutError(label, timeoutMs, last, lastError);
    }
    await sleep(intervalMs);
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
