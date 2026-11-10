import { circuitStateGauge } from '../observability/metrics.registry';

export interface CircuitBreakerOptions {
  failureThreshold: number;
  resetTimeoutMs: number;
  halfOpenMaxCalls?: number;
}

type State = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

const STATE_VALUE: Record<State, number> = { CLOSED: 0, HALF_OPEN: 1, OPEN: 2 };

export class CircuitOpenError extends Error {
  constructor(name: string) {
    super(`Circuit "${name}" is open`);
    this.name = 'CircuitOpenError';
  }
}

export class CircuitBreaker {
  private state: State = 'CLOSED';
  private failures = 0;
  private openedAt = 0;
  private halfOpenCalls = 0;

  constructor(
    private readonly name: string,
    private readonly options: CircuitBreakerOptions,
  ) {
    this.publishState();
  }

  get currentState(): State {
    return this.state;
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (Date.now() - this.openedAt >= this.options.resetTimeoutMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenCalls = 0;
        this.publishState();
      } else {
        throw new CircuitOpenError(this.name);
      }
    }
    if (this.state === 'HALF_OPEN' && this.halfOpenCalls >= (this.options.halfOpenMaxCalls ?? 1)) {
      throw new CircuitOpenError(this.name);
    }
    if (this.state === 'HALF_OPEN') {
      this.halfOpenCalls += 1;
    }
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }

  private onSuccess(): void {
    this.failures = 0;
    if (this.state !== 'CLOSED') {
      this.state = 'CLOSED';
      this.publishState();
    }
  }

  private onFailure(): void {
    this.failures += 1;
    if (this.state === 'HALF_OPEN' || this.failures >= this.options.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = Date.now();
      this.publishState();
    }
  }

  private publishState(): void {
    circuitStateGauge().set({ breaker: this.name }, STATE_VALUE[this.state]);
  }
}
